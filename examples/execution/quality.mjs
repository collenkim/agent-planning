import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute, requestHash, verifyExecution } from '../../dist/src/index.js';

assert.equal(process.env.CODE_AGENT_LIVE_EVAL, '1', '실제 모델 시험은 명시적으로 켜십시오.');
const config = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const root = mkdtempSync(join(tmpdir(), 'planning-quality-'));
const request = JSON.parse(readFileSync(new URL('../artifacts/request.json', import.meta.url), 'utf8'));
const source = [
  '합성 주문 정책. 별도 DB나 결제는 없다. 유효한 주문과 사용자 객체만 전달한다.',
  '기존 cancel(order, user)는 order.status만 확인하는 순수 로컬 처리다. 수정 파일은 cancel.mjs와 cancel.test.mjs만 허용한다.',
  'order.ownerId와 user.id는 비어 있지 않은 문자열이다. 두 값이 정확히 같고 order.status가 open일 때만 취소할 수 있다.',
  '성공은 order.status만 cancelled로 바꾸고 true를 반환한다. 타인 주문과 open 이외의 모든 상태(이미 취소 포함)는 false를 반환하고 어떤 값도 변경하지 않는다.',
  '시간 제한과 결제·환불 처리는 없다. Node.js ESM과 node:test를 사용한다.',
].join('\n');
const sha = text => createHash('sha256').update(text).digest('hex');
request.sourceRequest = '본인의 open 주문만 취소하고 다른 주문은 변경하지 않는다.';
request.artifacts = [];
const project = { root, projectId: request.projectId, inputs: [], outputs: [] };
function input(kind, text, id = kind) {
  const path = id + '.txt';
  writeFileSync(join(root, path), text, { flag: 'wx' });
  project.inputs.push({ path, type: 'file', revision: 'case-1' });
  request.artifacts.push({ id, kind, path, revision: 'case-1', projectId: request.projectId, sha256: sha(text) });
}
source.split('\n').forEach((line, i) => input('requirements', line, 'policy-' + (i + 1)));
for (const phase of ['requirements', 'design', 'plan']) {
  request.phase = request.binding.subject.phase = phase;
  request.binding.taskId = request.binding.dispatchId = request.requestId = 'case-' + phase;
  request.binding.subject.sourceInputHash = 'sha256:' + sha(JSON.stringify(request.artifacts)).slice(0, 16);
  const policy = { schema: 'agent-worker.artifact-policy', schemaVersion: 1, requestHash: requestHash(request),
    limits: { maxFileBytes: 65536, maxTotalBytes: 262144 }, projects: [project] };
  const result = await execute(request, policy, config);
  verifyExecution(request, result, policy);
  writeFileSync(join(root, phase + '.json'), JSON.stringify(result));
  const { draft } = result;
  console.log(JSON.stringify({ root, phase, status: draft.status, questions: draft.questions, modelCalled: result.modelCalled }));
  assert.ok(result.modelCalled && draft.status === 'ready' && draft.requirements.length);
  if (phase === 'requirements') {
    const cases = draft.requirements.flatMap(r => r.acceptance);
    assert.ok(cases.some(c => /true/.test(c.then) && /cancelled/.test(c.then)));
    const ac = JSON.stringify(cases.filter(c => /false/.test(c.then)));
    assert.match(ac, /타인|다른|불일치|같지 않|다르/);
    assert.match(ac, /보존|변경되지|유지|그대로|변경하지|불변|전과 (같|동일)|변화가 없|바뀌지|달라지지/);
  }
  if (phase === 'plan') {
    assert.deepEqual(draft.plan.files.map(f => f.path).sort(), ['cancel.mjs', 'cancel.test.mjs']);
    assert.ok(draft.testCases.length && draft.plan.tasks.length);
  } else input(phase, JSON.stringify(draft, null, 2));
}
