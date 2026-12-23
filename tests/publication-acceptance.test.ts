import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { contentHash, subjectHash } from '@code-agent/worker-contracts';
import { assertCurrentDelivery, prepareAcceptance } from '../src/contracts.js';
import { publish, verifyPublication, preparePublicationAcceptance } from '../src/publication.js';
import { publicationFixture } from './planning-fixture.js';

type Fixture = ReturnType<typeof publicationFixture>;
const publishFixture = (f: Fixture) => publish(f.request, f.envelope, f.current, f.inputPolicy, f.policy);
const accept = (f: Fixture) => preparePublicationAcceptance(f.request, f.envelope, f.current, f.inputPolicy, f.policy);

test('모든 단계의 실행·발행 전체를 재검증하며 수신 상태와 파일을 쓰지 않는다', t => {
  for (const phase of ['requirements', 'design', 'plan'] as const) {
    const f = publicationFixture(t, phase), published = publishFixture(f);
    const path = join(f.root, published.publication.bundle, 'publication.json');
    const before = fs.statSync(path).mtimeMs, state = structuredClone(f.current);
    const proposal = accept(f);
    assert.deepEqual(proposal.reviewQuestions, []);
    assert.equal(proposal.reviewQuestionsTruncated, false);
    assert.deepEqual(proposal.result, published.result);
    assert.deepEqual(proposal.draft, f.draft);
    assert.equal(proposal.envelopeHash, contentHash(f.envelope));
    assert.equal(proposal.verification.outputs.length, published.publication.files.length + 1);
    assert.equal(proposal.nextState.status, 'accepted');
    assert.deepEqual(proposal.nextState.receipt, { resultId: f.envelope.resultId, resultHash: contentHash(published.result) });
    assert.deepEqual(proposal.nextState, prepareAcceptance(f.request, published.result, f.current).nextState);
    assert.deepEqual(f.current, state);
    assert.equal(fs.statSync(path).mtimeMs, before);
    assertCurrentDelivery(f.current, proposal.expectedRevision, proposal.expectedStateHash);
    assert.deepEqual(verifyPublication(f.request, f.envelope, f.inputPolicy, f.policy).result, proposal.result);
  }
});

test('발행 전에는 수신하지 않고 폴더나 잠금도 만들지 않는다', t => {
  const f = publicationFixture(t);
  assert.throws(() => accept(f), { code: 'publication-io-failed' });
  assert.deepEqual(fs.readdirSync(join(f.root, 'published')), []);
  assert.equal(f.current.status, 'pending');
});

test('산출물뿐 아니라 원문·실행·결과·발행 메타데이터의 변조도 거부한다', t => {
  for (const name of ['plan.json', 'draft.json', '01-requirements.md', 'source-request.txt', 'execution.json', 'result.json', 'publication.json']) {
    const f = publicationFixture(t), published = publishFixture(f);
    const path = join(f.root, published.publication.bundle, name);
    fs.appendFileSync(path, 'tampered');
    assert.throws(() => accept(f), { code: 'artifact-hash-mismatch' });
    assert.equal(f.current.status, 'pending');
  }
});

test('파일 목록의 추가·누락과 하드 링크·junction을 거부한다', t => {
  for (const mode of ['extra', 'missing', 'hardlink', 'junction']) {
    const f = publicationFixture(t), published = publishFixture(f), bundle = join(f.root, published.publication.bundle);
    if (mode === 'extra') fs.writeFileSync(join(bundle, 'extra.txt'), 'untrusted');
    if (mode === 'missing') fs.unlinkSync(join(bundle, 'result.json'));
    if (mode === 'hardlink') fs.linkSync(join(bundle, 'plan.json'), join(f.root, 'alias.json'));
    if (mode === 'junction') {
      const moved = join(f.root, 'moved');
      // 두 절대 경로 모두 fixture 루트의 직접 자식·후손임을 고정한다.
      assert.ok(bundle.startsWith(f.root + '/') || bundle.startsWith(f.root + '\\'));
      fs.renameSync(bundle, moved);
      fs.symlinkSync(moved, bundle, process.platform === 'win32' ? 'junction' : 'dir');
    }
    assert.throws(() => accept(f), { code: mode === 'hardlink' ? 'artifact-hardlink-denied' : mode === 'junction' ? 'publication-policy-invalid' : 'publication-conflict' });
  }
});

test('취소·교체·낡은 배정은 입력 파일을 읽기 전에 거부한다', t => {
  for (const mode of ['cancelled', 'superseded', 'stale'] as const) {
    const f = publicationFixture(t);
    if (mode === 'stale') f.current.identity.binding.dispatchId = 'replacement';
    else f.current.status = mode;
    fs.unlinkSync(join(f.root, f.request.artifacts[0].path));
    assert.throws(() => accept(f), { code: mode === 'stale' ? 'stale-request' : 'inactive-dispatch' });
  }
});

test('발행 뒤 입력 변경과 실행 기록 변조를 수신 시 다시 확인한다', t => {
  const changed = publicationFixture(t); publishFixture(changed);
  fs.appendFileSync(join(changed.root, changed.request.artifacts[0].path), 'changed');
  assert.throws(() => accept(changed), { code: 'artifact-hash-mismatch' });
  const forged = publicationFixture(t); publishFixture(forged);
  forged.envelope.execution!.promptHash = 'f'.repeat(64);
  forged.policy.executionHash = contentHash(forged.envelope);
  assert.throws(() => accept(forged), { code: 'planning-execution-mismatch' });
});

test('중복 수신·정책을 바꾼 충돌·준비 뒤 CAS 경합을 구분한다', t => {
  const f = publicationFixture(t); publishFixture(f);
  const first = accept(f), second = accept(f);
  assert.deepEqual(first.nextState, second.nextState);
  f.current = first.nextState;
  assert.throws(() => accept(f), { code: 'duplicate-result' });
  assert.throws(() => publishFixture(f), { code: 'duplicate-result' });
  assert.throws(() => assertCurrentDelivery(f.current, second.expectedRevision, second.expectedStateHash), { code: 'concurrent-update' });
  f.policy.revision = 'publication:2';
  assert.throws(() => accept(f), { code: 'conflicting-result' });
});

test('검사 중 현재 슬롯이 바뀌면 수신 제안을 반환하지 않는다', t => {
  const f = publicationFixture(t); publishFixture(f);
  const read = fs.readdirSync;
  const mock = t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
    f.current.revision++;
    return read(...args);
  });
  assert.throws(() => accept(f), { code: 'concurrent-update' });
  assert.ok(mock.mock.callCount() > 0);
  assert.equal(f.current.status, 'pending');
});

test('미결 질문이 있는 결과도 수신만 하며 ready로 승격하지 않는다', t => {
  const f = publicationFixture(t, 'requirements');
  f.envelope.draft.status = 'needs-decision';
  f.envelope.draft.questions = [{ id: 'Q1', question: '취소 가능 상태를 정해 주세요.', reason: '정책 미결정' }];
  f.envelope.draftHash = contentHash(f.envelope.draft);
  f.envelope.execution!.outputHash = f.envelope.draftHash;
  f.policy.executionHash = contentHash(f.envelope);
  publishFixture(f);
  const result = accept(f);
  assert.equal(result.result.status, 'needs-decision');
  assert.deepEqual(result.result.questions, f.envelope.draft.questions);
  assert.equal(result.nextState.status, 'accepted');
  assert.equal(f.current.status, 'pending');
});

test('새 CLI 명령은 JSON 하나를 출력하고 인자·상태를 보존한다', t => {
  const f = publicationFixture(t);
  const values = [f.request, f.envelope, f.current, f.inputPolicy, f.policy];
  const paths = values.map((value, i) => { const path = join(f.root, 'arg-' + i + '.json'); fs.writeFileSync(path, JSON.stringify(value)); return path; });
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const run = (command: string, args: string[]) => {
    const result = spawnSync(process.execPath, [cli, command, ...args], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.equal(result.status, 0, result.stdout + result.stderr); assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(run('prepare-dispatch', [paths[0], paths[3]]).delivery, f.current);
  publishFixture(f);
  assert.equal(run('verify-publication', [paths[0], paths[1], paths[3], paths[4]]).status, 'verified');
  const proposal = run('prepare-publication-acceptance', paths);
  assert.equal(proposal.status, 'eligible');
  assert.equal(proposal.validation, 'planning-publication-delivery');
  paths.forEach((path, i) => assert.deepEqual(JSON.parse(fs.readFileSync(path, 'utf8')), values[i]));
});

test('검증한 계획 산출물은 별도 배정·읽기 정책으로 실제 agent-review 계약에 전달된다', async t => {
  const review = await import(new URL('../../../agent-review/dist/src/index.js', import.meta.url).href);
  const f = publicationFixture(t); publishFixture(f);
  const accepted = accept(f);
  assert.equal(f.request.binding.subject.kind, 'planning');
  if (f.request.binding.subject.kind !== 'planning') throw new Error('fixture 역할 불일치');
  const binding = { ...f.request.binding, taskId: 'critic', dispatchId: 'critic-dispatch', attempt: 1,
    subject: { kind: 'plan-review', sourceInputHash: f.request.binding.subject.sourceInputHash, planHash: 'sha256:0123456789abcdef' } };
  // 테스트용 호출자가 새 배정·계획 스냅샷과 읽기 정책을 제공한다. 자동 배정 구현이 아니다.
  const request = review.validateRequest({ schema: 'agent-review.request', schemaVersion: 2,
    requestId: 'critic-request', projectId: f.request.projectId, kind: 'plan', binding, subjectHash: subjectHash(binding.subject),
    criteria: [{ id: 'C1', description: '계획과 테스트가 요구를 충족하는지 확인' }], artifacts: accepted.result.artifacts });
  const policy = { ...f.inputPolicy, requestHash: review.requestHash(request), projects: [{ projectId: request.projectId, root: f.root,
    inputs: request.artifacts.map((a: { path: string; revision: string }) => ({ path: a.path, type: 'file', revision: a.revision })), outputs: [] }] };
  const evidence = ['01-requirements.md', 'plan.json', '07-test-spec.md'].map(name => {
    const artifact = request.artifacts.find((a: { path: string }) => a.path.endsWith('/' + name));
    return { type: 'lines', artifactId: artifact.id, startLine: 1, endLine: 1, quote: fs.readFileSync(join(f.root, artifact.path), 'utf8').split('\n')[0] };
  });
  const assessment = { schema: 'agent-review.assessment', schemaVersion: 1,
    criteria: [{ criterionId: 'C1', outcome: 'no-issue', explanation: '합성 계약 fixture', evidence }], findings: [], questions: [] };
  assert.equal(review.verifyAssessment(request, assessment, policy).payload.status, 'no-findings');
  assert.equal(review.createDeliveryState(request).status, 'pending');
  assert.equal(f.current.status, 'pending');
  assert.throws(() => review.verifyAssessment(request, assessment, f.inputPolicy), { code: 'artifact-policy-mismatch' });
  fs.appendFileSync(join(f.root, request.artifacts[0].path), 'changed');
  assert.throws(() => review.verifyAssessment(request, assessment, policy), { code: 'artifact-hash-mismatch' });
});
