import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { contentHash } from '@code-agent/worker-contracts';
import { prepareVerifiedAcceptance } from '../src/artifacts.js';
import { publish } from '../src/publication.js';
import { publicationFixture } from './planning-fixture.js';

function run(f: ReturnType<typeof publicationFixture>) { return publish(f.request, f.envelope, f.current, f.inputPolicy, f.policy); }
test('세 단계 산출물·원문·v2 결과를 함께 발행하며 호출자 상태는 보존한다', t => {
  for (const phase of ['requirements', 'design', 'plan'] as const) {
    const f = publicationFixture(t, phase), before = structuredClone(f.current);
    const result = run(f), bundle = join(f.root, result.publication.bundle);
    assert.equal(result.result.status, 'ready');
    assert.equal(result.acceptance, 'pending');
    assert.deepEqual(f.current, before);
    assert.equal(fs.readFileSync(join(bundle, 'source-request.txt'), 'utf8'), f.request.sourceRequest);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(bundle, 'result.json'), 'utf8')), result.result);
    for (const artifact of result.result.artifacts) assert.ok(fs.existsSync(join(f.root, artifact.path)));
    const outputPolicy = structuredClone(f.inputPolicy);
    outputPolicy.projects[0].outputs = [{ path: result.publication.bundle, type: 'directory', revision: f.policy.revision }] as never[];
    const proposal = prepareVerifiedAcceptance(f.request, result.result, f.current, outputPolicy);
    assert.equal(proposal.nextState.status, 'accepted');
    assert.deepEqual(f.current, before);
    if (phase === 'plan') {
      const spec = fs.readFileSync(join(bundle, '07-test-spec.md'), 'utf8');
      assert.match(spec, /\| TC-1 \| Unit \| AC-R1-1 \|/);
      assert.match(spec, /NOT_RUN/); assert.doesNotMatch(spec, /PASS/);
    }
  }
});
test('생성 plan.json은 기존 feature/refactor 계획 스키마와 연결된다', t => {
  const require = createRequire(import.meta.url);
  const { PlanSchema, RefactorPlanSchema } = require('../../../code-agent/dist/core/plan.js');
  for (const domain of [null, { name: 'order', label: '주문', root: '', directory: 'order' }]) {
    const f = publicationFixture(t);
    f.envelope.draft.plan!.domain = domain;
    f.envelope.draftHash = contentHash(f.envelope.draft); f.envelope.execution!.outputHash = f.envelope.draftHash;
    f.policy.executionHash = contentHash(f.envelope);
    const result = run(f);
    const plan = JSON.parse(fs.readFileSync(join(f.root, result.publication.bundle, 'plan.json'), 'utf8'));
    assert.equal((domain ? PlanSchema : RefactorPlanSchema).safeParse(plan).success, true);
  }
});
test('같은 결과 재발행은 파일을 바꾸지 않고 같은 결과를 돌려준다', t => {
  const f = publicationFixture(t), first = run(f);
  const path = join(f.root, first.publication.bundle, 'result.json');
  const before = fs.statSync(path).mtimeMs;
  assert.deepEqual(run(f), first); assert.equal(fs.statSync(path).mtimeMs, before);
  fs.writeFileSync(path, 'tampered');
  assert.throws(() => run(f), { code: 'publication-conflict' });
  assert.equal(fs.readFileSync(path, 'utf8'), 'tampered');
});
test('취소·교체·수신 완료·낡은 배정은 발행 전에 차단된다', t => {
  for (const status of ['cancelled', 'superseded', 'accepted', 'stale'] as const) {
    const f = publicationFixture(t);
    if (status === 'stale') f.current.identity.binding.attempt++;
    else { f.current.status = status; if (status === 'accepted') f.current.receipt = { resultId: 'old', resultHash: 'f'.repeat(64) }; }
    assert.throws(() => run(f), { code: status === 'stale' ? 'stale-request' : status === 'accepted' ? 'conflicting-result' : 'inactive-dispatch' });
    assert.deepEqual(fs.readdirSync(join(f.root, 'published')), []);
  }
});
test('발행 정책의 요청·실행·프로젝트·경로와 크기 한도를 확인한다', t => {
  for (const change of [{ requestHash: 'f'.repeat(64) }, { executionHash: 'f'.repeat(64) }, { projectId: 'other' },
    { directory: '../escape' }, { directory: '.git' }, { directory: '.' }, { directory: 'C:/outside' }]) {
    const f = publicationFixture(t); Object.assign(f.policy, change);
    assert.throws(() => run(f), { code: 'publication-policy-invalid' });
    assert.deepEqual(fs.readdirSync(join(f.root, 'published')), []);
  }
  const f = publicationFixture(t); f.policy.limits.maxFileBytes = 1;
  assert.throws(() => run(f), { code: 'publication-limit' });
  assert.deepEqual(fs.readdirSync(join(f.root, 'published')), []);
});
test('기존 발행 잠금이 있으면 쓰거나 잠금을 지우지 않는다', t => {
  const f = publicationFixture(t), lock = join(f.root, 'published', '.planning-' + f.policy.executionHash + '.lock');
  fs.writeFileSync(lock, 'another-publisher');
  assert.throws(() => run(f), { code: 'publication-busy' });
  assert.equal(fs.readFileSync(lock, 'utf8'), 'another-publisher');
  assert.deepEqual(fs.readdirSync(join(f.root, 'published')), [lock.split(/[\\/]/).at(-1)]);
});
test('발행 중 rename 실패는 부분 묶음을 공개하지 않고 재시도할 수 있다', t => {
  const f = publicationFixture(t);
  const mock = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('private-path'), { code: 'EIO' }); });
  assert.throws(() => run(f), error => error instanceof Error && 'code' in error && error.code === 'publication-io-failed' && !error.message.includes('private-path'));
  assert.deepEqual(fs.readdirSync(join(f.root, 'published')), []);
  mock.mock.restore(); assert.equal(run(f).result.status, 'ready');
});
test('발행 중 배정 개정이 바뀌면 임시 묶음을 제거하고 공개하지 않는다', t => {
  const f = publicationFixture(t), original = fs.fsyncSync;
  t.mock.method(fs, 'fsyncSync', (fd: number) => { f.current.revision++; original(fd); });
  assert.throws(() => run(f), { code: 'concurrent-update' });
  assert.deepEqual(fs.readdirSync(join(f.root, 'published')), []);
});
test('발행 위치 junction과 기존 묶음의 hardlink를 거부한다', t => {
  const f = publicationFixture(t);
  fs.symlinkSync(join(f.root, 'published'), join(f.root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  const policy = { ...f.policy, directory: 'alias' };
  assert.throws(() => publish(f.request, f.envelope, f.current, f.inputPolicy, policy), { code: 'publication-policy-invalid' });
  const result = run(f), path = join(f.root, result.publication.bundle, 'plan.json');
  fs.linkSync(path, join(f.root, 'linked-plan.json'));
  assert.throws(() => run(f), { code: 'publication-conflict' });
});
test('CLI의 발행·검사 결과는 JSON 하나이며 입력 파일을 보존한다', t => {
  const f = publicationFixture(t), values = [f.request, f.envelope, f.current, f.inputPolicy, f.policy];
  const paths = values.map((value, i) => { const path = join(f.root, 'arg-' + i + '.json'); fs.writeFileSync(path, JSON.stringify(value)); return path; });
  const before = paths.map(path => fs.readFileSync(path, 'utf8'));
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'publish', ...paths], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.equal(result.status, 0, result.stdout + result.stderr); assert.equal(result.stderr, '');
  assert.equal(JSON.parse(result.stdout).status, 'published');
  assert.deepEqual(paths.map(path => fs.readFileSync(path, 'utf8')), before);
});
test('저장소 예제는 실제 모델 없이 발행과 재시도를 재현한다', () => {
  const script = fileURLToPath(new URL('../../examples/publication/run.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.actualModelCalled, false); assert.equal(output.repeatIdentical, true);
  assert.equal(output.callerState, 'pending');
  assert.equal(output.proposedState, 'accepted'); assert.equal(output.duplicateRejected, true);
  assert.deepEqual(output.preparedDocumentFiles, ['01-requirements.md']);
});
