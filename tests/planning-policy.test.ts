import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { contentHash } from '@code-agent/worker-contracts';
import { captureContext } from '@code-agent/worker-runtime';
import { requestHash } from '../src/contracts.js';
import { evaluateDraft } from '../src/planning-policy.js';
import { verifyDraft, verifyExecution } from '../src/execution.js';
import { PlanningError, type PlanningDraft } from '../src/planning-schema.js';
import { publicationFixture, readyDraft } from './planning-fixture.js';

const code = (name: string) => (error: unknown) => error instanceof PlanningError && error.code === name;
test('연동은 단일 파일 소유와 선행 순서 및 작업별 요구 연결을 검사한다', t => {
  const f = publicationFixture(t);
  const docs = captureContext(requestHash(f.request), f.request.artifacts, f.inputPolicy, 65536).documents;
  docs.push({ ...docs[0], id: 'context', kind: 'contract', path: '.worker-context/context.json', text: '{}' });
  const plan = f.draft.plan!;
  const second = { ...plan.tasks[0], id: 'T2', dependsOn: ['T1'] };
  plan.tasks.push(second);
  f.draft.testCases[0].tasks.push('T2');
  const check = () => evaluateDraft(f.request, f.draft, docs);
  assert.throws(check, { code: 'planning-reference-invalid', taskIssue: { kind: 'duplicate-owner', taskId: 'T2' } });
  second.files = ['src/another.ts'];
  plan.files.push({ ...plan.files[0], path: second.files[0] });
  assert.deepEqual(check(), f.draft);
  assert.equal(verifyDraft(f.request, f.draft, f.inputPolicy).trace[0].acceptance[0].tasks[1].tests[0].category, 'normal');
  plan.tasks.reverse();
  assert.throws(check, { code: 'planning-reference-invalid', taskIssue: { kind: 'dependency-order', taskId: 'T2' } });
  plan.tasks.reverse();
  const stage = plan.files[0].stage;
  plan.sequence.push({ step: 'later', why: '후속 처리' });
  plan.files[0].stage = plan.tasks[0].stage = 'later';
  second.dependsOn = [];
  assert.throws(check, { code: 'planning-reference-invalid', taskIssue: { kind: 'stage-order', taskId: 'T2' } });
  plan.sequence.pop();
  plan.files[0].stage = plan.tasks[0].stage = stage;
  second.dependsOn = ['T1'];
  const r = f.draft.requirements[0];
  f.draft.requirements.push({ ...r, id: 'R2', acceptance: [{ ...r.acceptance[0], id: 'AC-R2-1' }] });
  f.draft.decisions[0].requirements.push('R2');
  second.requirements = ['R1', 'R2'];
  plan.tasks[0].requirements = ['R1','R2'];
  plan.files[0].requirements = ['R1','R2'];
  plan.tasks[0].acceptance = ['AC-R1-1', 'AC-R2-1'];
  f.draft.testCases[0].acceptance.push('AC-R2-1');
  assert.throws(check, { code: 'planning-coverage-missing', taskIssue: { kind: 'task-coverage', taskId: 'T2' } });
  plan.files[1].requirements = ['R1', 'R2'];
  assert.throws(check, code('planning-coverage-missing'));
  second.acceptance = ['AC-R1-1','AC-R2-1'];
  assert.deepEqual(check(), f.draft);
  docs[0].path = '.worker-context/analysis.draft.json';
  docs[0].text = '{';
  assert.throws(check, code('planning-reference-invalid'));
});

test('세 역할은 원문·검증한 근거·단계별 연결을 검사한다', t => {
  for (const phase of ['requirements', 'design', 'plan'] as const) {
    const f = publicationFixture(t, phase);
    assert.deepEqual(verifyDraft(f.request, f.draft, f.inputPolicy).draft, f.draft);
    assert.deepEqual(verifyExecution(f.request, f.envelope, f.inputPolicy), f.envelope);
  }
});
test('원문 일부 누락·인용 변조·잘못된 자료 줄과 단계 불일치를 거부한다', t => {
  const f = publicationFixture(t);
  const cases: [string, (draft: PlanningDraft) => void][] = [
    ['planning-coverage-missing', d => { d.requirements[0].sourceQuotes = ['자신의 주문']; }],
    ['planning-evidence-mismatch', d => { d.requirements[0].sourceQuotes = ['없는 조건']; }],
    ['planning-evidence-mismatch', d => { d.decisions[0].evidence[0].quote = '다른 원문'; }],
    ['planning-evidence-mismatch', d => { d.decisions[0].evidence[0].endLine = 100; }],
    ['planning-evidence-mismatch', d => { d.decisions[0].evidence[0].artifactId = 'unknown'; }],
    ['planning-draft-invalid', d => { d.phase = 'requirements'; }],
    ['planning-draft-invalid', d => { d.status = 'needs-decision'; }],
  ];
  for (const [error, mutate] of cases) {
    const draft = structuredClone(f.draft); mutate(draft);
    assert.throws(() => verifyDraft(f.request, draft, f.inputPolicy), code(error));
  }
});
test('AC·작업·테스트·파일의 누락과 참조 위조, 보존 조건 축소를 거부한다', t => {
  const f = publicationFixture(t);
  const cases: [string, (draft: PlanningDraft) => void][] = [
    ['planning-reference-invalid', d => { d.requirements.push(d.requirements[0]); }],
    ['planning-reference-invalid', d => { d.requirements[0].acceptance[0].id = 'AC-R9-1'; }],
    ['planning-reference-invalid', d => { d.plan!.tasks[0].files = ['src/unknown.ts']; }],
    ['planning-reference-invalid', d => { d.plan!.tasks[0].acceptance = ['AC-R1-9']; }],
    ['planning-reference-invalid', d => { d.plan!.tasks[0].dependsOn = ['T1']; }],
    ['planning-reference-invalid', d => { d.testCases[0].tasks = ['T9']; }],
    ['planning-reference-invalid', d => { d.plan!.sequence[0].step = 'unknown'; }],
    ['planning-reference-invalid', d => { d.plan!.files[0].from = 'src/old.ts'; }],
    ['planning-reference-invalid', d => { d.plan!.files.push({ ...d.plan!.files[0], path: 'SRC/ORDER.ts' }); }],
    ['planning-coverage-missing', d => { d.testCases = []; }],
    ['planning-coverage-missing', d => { d.decisions = []; }],
    ['planning-coverage-missing', d => { d.plan!.preserve = []; }],
    ['planning-coverage-missing', d => { d.plan!.files.push({ ...d.plan!.files[0], path: 'src/unused.ts' }); }],
  ];
  for (const [error, mutate] of cases) {
    const draft = structuredClone(f.draft); mutate(draft);
    assert.throws(() => verifyDraft(f.request, draft, f.inputPolicy), code(error));
  }
});
test('작업 DAG의 다단 순환과 각 작업별 AC 검증 공백을 거부한다', t => {
  const f = publicationFixture(t);
  const cyclic = structuredClone(f.draft);
  cyclic.plan!.tasks.push({ ...cyclic.plan!.tasks[0], id: 'T2', dependsOn: ['T1'] });
  cyclic.plan!.tasks[0].dependsOn = ['T2'];
  assert.throws(() => verifyDraft(f.request, cyclic, f.inputPolicy), code('planning-reference-invalid'));
  const missing = structuredClone(f.draft);
  missing.plan!.tasks.push({ ...missing.plan!.tasks[0], id: 'T2', dependsOn: ['T1'] });
  assert.throws(() => verifyDraft(f.request, missing, f.inputPolicy), code('planning-coverage-missing'));
  missing.testCases[0].tasks.push('T2');
  assert.deepEqual(verifyDraft(f.request, missing, f.inputPolicy).draft, missing);
});
test('경로 이탈·장치 이름·관리 디렉터리를 계획 파일로 받지 않는다', t => {
  const f = publicationFixture(t);
  for (const path of ['../escape.ts', 'C:/escape.ts', 'src\\bad.ts', 'src/CON', '.git/config', '.CODE-AGENT/state']) {
    const draft = structuredClone(f.draft);
    draft.plan!.files[0].path = path; draft.plan!.tasks[0].files = [path];
    assert.throws(() => verifyDraft(f.request, draft, f.inputPolicy), code('planning-draft-invalid'));
  }
});
test('대기 초안은 질문을 보존하고 준비 완료로 승격하지 않는다', t => {
  const f = publicationFixture(t, 'requirements');
  const draft = readyDraft('requirements');
  draft.status = 'needs-decision'; draft.questions = [{ id: 'Q-1', question: '취소 가능 조건은?', reason: '업무 결정 필요' }];
  draft.requirements = [];
  assert.equal(verifyDraft(f.request, draft, f.inputPolicy).draft.status, 'needs-decision');
});
test('앞 단계가 발행한 요구·수락 기준·설계·가정은 다음 단계에서 축소하지 않는다', t => {
  const f = publicationFixture(t);
  const docs = captureContext(requestHash(f.request), f.request.artifacts, f.inputPolicy, 65536).documents;
  const previous = readyDraft('requirements');
  const structured = { ...docs[0], id: 'upstream', text: JSON.stringify(previous) };
  assert.deepEqual(evaluateDraft(f.request, f.draft, [...docs, structured]), f.draft);
  previous.requirements[0].acceptance.push({ id: 'AC-R1-2', given: '타인 주문', when: '취소 요청', then: '거부하며 상태 보존' });
  structured.text = JSON.stringify(previous);
  assert.throws(() => evaluateDraft(f.request, f.draft, [...docs, structured]), code('planning-reference-invalid'));
  const design = readyDraft('design'); design.decisions[0].decision = '확정 설계 변경';
  const designDoc = { ...docs[1], id: 'upstream-design', text: JSON.stringify(design) };
  assert.throws(() => evaluateDraft(f.request, f.draft, [...docs, designDoc]), code('planning-reference-invalid'));
});
test('실행 봉투의 요청·출력·프롬프트·실행 기록을 대조한다', t => {
  const f = publicationFixture(t);
  for (const mutate of [
    (e: typeof f.envelope) => { e.binding = { ...e.binding, attempt: 2 }; },
    (e: typeof f.envelope) => { e.execution!.promptHash = 'f'.repeat(64); },
    (e: typeof f.envelope) => { e.execution!.outputHash = 'f'.repeat(64); },
    (e: typeof f.envelope) => { e.execution!.runId = 'other'; },
    (e: typeof f.envelope) => { e.execution!.turnId = null; },
    (e: typeof f.envelope) => { e.execution!.finishedAt = '2025-01-01T00:00:00Z'; },
    (e: typeof f.envelope) => { e.draftHash = 'f'.repeat(64); },
    (e: typeof f.envelope) => { e.modelCalled = false; },
  ]) {
    const envelope = structuredClone(f.envelope); mutate(envelope);
    assert.throws(() => verifyExecution(f.request, envelope, f.inputPolicy), code('planning-execution-mismatch'));
  }
  const forged = structuredClone(f.envelope);
  forged.draft.requirements[0].title = '변조'; forged.draftHash = contentHash(forged.draft);
  assert.throws(() => verifyExecution(f.request, forged, f.inputPolicy), code('planning-execution-mismatch'));
});
test('실제 입력이 바뀌면 초안과 발행 재검증 모두 차단한다', t => {
  const f = publicationFixture(t);
  const docs = captureContext(requestHash(f.request), f.request.artifacts, f.inputPolicy, 65536).documents;
  assert.deepEqual(evaluateDraft(f.request, f.draft, docs), f.draft);
  fs.writeFileSync(join(f.root, f.request.artifacts[0].path), '다른 자료');
  assert.throws(() => verifyExecution(f.request, f.envelope, f.inputPolicy), { code: 'artifact-hash-mismatch' });
});
