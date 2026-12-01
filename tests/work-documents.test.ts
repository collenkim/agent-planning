import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { contentHash } from '@code-agent/worker-contracts';
import { captureContext } from '@code-agent/worker-runtime';
import { requestHash } from '../src/contracts.js';
import { planningJob, verifyDraft } from '../src/execution.js';
import { evaluateDraft } from '../src/planning-policy.js';
import { renderDocuments, renderWorkDocuments } from '../src/render.js';
import { publish, preparePublicationAcceptance } from '../src/publication.js';
import { publicationFixture, readyDraft } from './planning-fixture.js';
import type { PlanningDraft } from '../src/planning-schema.js';

const require = createRequire(import.meta.url);
const { preparePlanningWorkerDocuments } = require('../../../code-agent/dist/agent/planningWorkerDocuments.js');
const { stagedDocumentProblems } = require('../../../code-agent/dist/agent/stagedChecks.js');
function detailedDraft(phase: PlanningDraft['phase'] = 'plan'): PlanningDraft {
  const draft = readyDraft(phase), evidence = [{ artifactId: 'req-1', startLine: 1, endLine: 1, quote: '검증된 문서' }];
  const statement = (text: string) => ({ text, evidence: structuredClone(evidence) });
  draft.documentation = { schemaVersion: 1,
    requirements: [{ requirement: 'R1', data: '주문 상태와 소유자', interfaces: '취소 서비스 호출', existingCode: '주문 서비스 수정' }],
    design: phase === 'requirements' ? null : {
      components: [statement('주문 서비스는 취소 권한과 상태 전이를 담당한다.')],
      flow: [statement('주문 조회 → 소유자 검사 → 취소 가능 검사 → 한 트랜잭션에서 상태 변경')],
      api: [statement('취소 요청은 주문 ID와 사용자 ID를 받고 취소 상태 또는 권한 오류를 반환한다.')],
      data: [statement('주문의 상태 필드를 갱신한다. 소유자와 주문 식별자는 보존한다.')],
      functions: [{ requirement: 'R1', input: '주문 ID와 요청자', processing: '권한과 상태를 확인한 뒤 취소', output: '취소된 주문 상태' }],
      rules: { items: [{ id: 'BR-1', requirements: ['R1'], condition: '본인 소유이며 취소 가능한 주문', outcome: '취소 상태로 전환', evidence }], none: null },
      exceptions: { items: [{ id: 'EX-1', requirements: ['R1'], condition: '소유자가 아닌 요청', outcome: '권한 오류와 상태 보존', evidence }], none: null },
    }, reproduction: null };
  return draft;
}
function fixture(t: Parameters<typeof publicationFixture>[0], phase: PlanningDraft['phase'] = 'plan') {
  const f = publicationFixture(t, phase);
  f.draft = detailedDraft(phase); f.envelope.draft = f.draft;
  return f;
}
function refresh(f: ReturnType<typeof fixture>) {
  f.envelope.draftHash = contentHash(f.draft); f.envelope.execution!.outputHash = f.envelope.draftHash;
  f.policy.executionHash = contentHash(f.envelope);
}
function workFor(f: ReturnType<typeof fixture>, phase: string, kind = 'feature') {
  const write = (path: string, content: string) => { fs.mkdirSync(dirname(join(f.root, path)), { recursive: true }); fs.writeFileSync(join(f.root, path), content); };
  write('requirement.md', f.request.sourceRequest);
  write('src/order.ts', 'export const state = "pending";\n');
  write('tests/order.test.ts', '// TC-1 주문 상태 단언 fixture\n');
  write('empty.gitconfig', '');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: f.root, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(f.root, 'empty.gitconfig') } }).trim();
  git('init', '-q'); git('add', '--', 'src/order.ts', 'tests/order.test.ts');
  git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
  const stages = [
    { key: 'tests', kind: 'test', scope: 'project', outputDirs: ['tests'], base: 'tests', kinds: [] },
    { key: 'service', kind: 'code', scope: 'project', outputDirs: ['src'], kinds: [] },
  ];
  const work = { repoRoot: f.root, active: { id: 'DOC-1', target: 'order', phase, planningVersion: 1, spec: 'requirement.md', baseCommit: git('rev-parse', 'HEAD') },
    order: { kind, scope: ['src'], preserve: f.request.scope.preserve },
    manifest: { domainBase: 'src', domainRoots: [''], conventions: [], docs: {}, commands: {}, stages }, stages };
  const previous = renderDocuments(f.request, detailedDraft('design'));
  for (const doc of previous.filter(doc => ['01-requirements.md', '03-design.md', '04-functional.md'].includes(doc.file))) write('doc/work/DOC-1/' + doc.file, doc.content);
  write('doc/work/DOC-1/02-analysis.md', '# 기존 담당의 영향 분석\n\n## 기존 시스템 분석\n주문 서비스\n\n## 영향 범위\n| R1 | src/order.ts | 호출자 | 상태 전이 |\n\n## Risk\n권한 회귀\n');
  return { work, write };
}

test('상세 문서의 요구 연결·섹션 근거·업무 규칙·재현 TC를 검사한다', t => {
  const f = fixture(t);
  const schema = planningJob(f.request, []).outputSchema;
  const allPropertiesRequired = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const value = node as Record<string, any>;
    if (value.type === 'object') {
      assert.equal(value.additionalProperties, false);
      assert.deepEqual([...value.required].sort(), Object.keys(value.properties).sort());
    }
    Object.values(value).forEach(item => Array.isArray(item) ? item.forEach(allPropertiesRequired) : allPropertiesRequired(item));
  };
  allPropertiesRequired(schema);
  assert.deepEqual(verifyDraft(f.request, f.draft, f.inputPolicy).draft, f.draft);
  for (const change of [
    (d: PlanningDraft) => { d.documentation!.requirements[0].requirement = 'R9'; },
    (d: PlanningDraft) => { d.documentation!.design!.flow[0].evidence[0].quote = '없는 근거'; },
    (d: PlanningDraft) => { d.documentation!.design!.api[0].text = '해당 없음'; },
    (d: PlanningDraft) => { d.documentation!.design!.functions.push(d.documentation!.design!.functions[0]); },
    (d: PlanningDraft) => { d.documentation!.design!.rules.items[0].id = 'invalid'; },
    (d: PlanningDraft) => { d.documentation!.design!.exceptions.items = []; },
    (d: PlanningDraft) => { d.documentation!.reproduction = { mode: 'local', reason: null, testCases: ['TC-9'] }; },
    (d: PlanningDraft) => { d.documentation!.reproduction = { mode: 'log', reason: null, testCases: ['TC-1'] }; },
  ]) {
    const draft = structuredClone(f.draft); change(draft);
    assert.throws(() => verifyDraft(f.request, draft, f.inputPolicy));
  }
  const none = structuredClone(f.draft);
  none.documentation!.design!.exceptions = { items: [], none: {
    text: '합성 예제에서 별도 예외 정책을 추가하지 않는 이유', evidence: none.decisions[0].evidence } };
  assert.deepEqual(verifyDraft(f.request, none, f.inputPolicy).draft, none);
});

test('확정된 상세 요구·설계는 다음 단계에서 바꾸거나 생략할 수 없다', t => {
  const f = fixture(t), captured = captureContext(requestHash(f.request), f.request.artifacts, f.inputPolicy, 65536);
  const previous = { ...captured.documents[1], text: JSON.stringify(detailedDraft('design')) };
  assert.deepEqual(evaluateDraft(f.request, f.draft, [...captured.documents, previous]), f.draft);
  const changed = structuredClone(f.draft); changed.documentation!.design!.api[0].text = '변경한 API';
  assert.throws(() => evaluateDraft(f.request, changed, [...captured.documents, previous]), { code: 'planning-reference-invalid' });
  delete changed.documentation;
  assert.throws(() => evaluateDraft(f.request, changed, [...captured.documents, previous]), { code: 'planning-reference-invalid' });
});

test('문서 세트는 해당 역할 출력만 포함하며 대기 상태는 완료 문서를 내보내지 않는다', t => {
  for (const phase of ['requirements', 'design', 'plan'] as const) {
    const f = fixture(t, phase); refresh(f);
    publish(f.request, f.envelope, f.current, f.inputPolicy, f.policy);
    const value = preparePublicationAcceptance(f.request, f.envelope, f.current, f.inputPolicy, f.policy).workDocuments;
    assert.deepEqual(value, renderWorkDocuments(f.request, f.draft));
    assert.deepEqual(value.documents.map(item => item.file), phase === 'requirements' ? ['01-requirements.md'] : phase === 'design' ? ['03-design.md', '04-functional.md'] : ['plan.json', '07-test-spec.md']);
    f.draft.status = 'needs-context'; f.draft.questions = [{ id: 'Q1', question: '근거 요청', reason: '누락' }];
    assert.deepEqual(renderWorkDocuments(f.request, f.draft).documents, []);
  }
});

test('발행된 요구·설계 문서를 기존 게이트로 검사하고 지시서의 출처 ID를 연결한다', t => {
  for (const phase of ['requirements', 'design'] as const) {
    const f = fixture(t, phase), role = phase === 'requirements' ? 'analysis' : phase;
    const { work } = workFor(f, role), before = structuredClone(work);
    refresh(f); publish(f.request, f.envelope, f.current, f.inputPolicy, f.policy);
    const proposal = preparePublicationAcceptance(f.request, f.envelope, f.current, f.inputPolicy, f.policy);
    const result = preparePlanningWorkerDocuments(work, role, proposal.workDocuments);
    assert.equal(result.status, 'ready', result.problems.join('\n'));
    assert.deepEqual(stagedDocumentProblems(work, role, result.documents), []);
    if (role === 'analysis') assert.match(result.documents[0].content, /출처: REQ-1/);
    assert.deepEqual(work, before);
    assert.equal(fs.existsSync(join(f.root, '.code-agent')), false);
    assert.equal(f.current.status, 'pending');
  }
});

test('feature·refactor·fix 계획의 실제 제출 게이트와 재현 계약을 유지한다', t => {
  for (const kind of ['feature', 'refactor', 'fix']) {
    const f = fixture(t), { work } = workFor(f, 'plan', kind);
    if (kind === 'feature') f.draft.plan!.domain = { name: 'order', label: '주문', root: '', directory: 'order' };
    if (kind === 'fix') {
      const plan = f.draft.plan!;
      plan.files.unshift({ ...plan.files[0], path: 'tests/order.test.ts', stage: 'tests' });
      plan.tasks[0].id = 'T2'; plan.tasks[0].dependsOn = ['T1'];
      plan.tasks.unshift({ ...plan.tasks[0], id: 'T1', stage: 'tests', files: ['tests/order.test.ts'], dependsOn: [] });
      plan.sequence.unshift({ step: 'tests', why: '재현 테스트부터 검증' });
      f.draft.testCases[0].tasks = ['T1', 'T2'];
      f.draft.documentation!.reproduction = { mode: 'local', reason: null, testCases: ['TC-1'] };
    }
    refresh(f); publish(f.request, f.envelope, f.current, f.inputPolicy, f.policy);
    const projection = preparePublicationAcceptance(f.request, f.envelope, f.current, f.inputPolicy, f.policy).workDocuments;
    const before = fs.readFileSync(join(f.root, 'doc/work/DOC-1/02-analysis.md'), 'utf8');
    const result = preparePlanningWorkerDocuments(work, 'plan', projection);
    assert.equal(result.status, 'ready', kind + ': ' + result.problems.join('\n'));
    assert.deepEqual(stagedDocumentProblems(work, 'plan', result.documents), []);
    assert.equal(fs.existsSync(join(f.root, 'doc/work/DOC-1/plan.json')), false);
    assert.equal(fs.readFileSync(join(f.root, 'doc/work/DOC-1/02-analysis.md'), 'utf8'), before);
    if (kind === 'fix') {
      const changed = structuredClone(projection); changed.documents[1].content = changed.documents[1].content.replace('## 재현', '## 다른 항목');
      const rejected = preparePlanningWorkerDocuments(work, 'plan', changed);
      assert.equal(rejected.status, 'blocked'); assert.match(rejected.problems.join('\n'), /TST-REPRO/);
      const logged = structuredClone(projection);
      logged.documents[1].content = logged.documents[1].content.replace('## 재현\n\n', '## 재현\n\n- 방식: 로그 근거 — 운영 데이터 필요\n');
      assert.match(preparePlanningWorkerDocuments(work, 'plan', logged).problems.join('\n'), /TST-REPRO/);
    }
    if (kind === 'refactor') {
      const changed = structuredClone(projection), plan = JSON.parse(changed.documents[0].content);
      plan.preserve = []; changed.documents[0].content = JSON.stringify(plan);
      assert.match(preparePlanningWorkerDocuments(work, 'plan', changed).problems.join('\n'), /PLN-PRESERVE/);
    }
    if (kind === 'feature') {
      const changed = structuredClone(projection), plan = JSON.parse(changed.documents[0].content);
      plan.files[0].path = 'outside/order.ts'; plan.tasks[0].files = ['outside/order.ts'];
      changed.documents[0].content = JSON.stringify(plan);
      assert.match(preparePlanningWorkerDocuments(work, 'plan', changed).problems.join('\n'), /PLN-PATH/);
    }
  }
});

test('상세 문서 없는 이전 v2는 독립 발행을 유지하고 기존 설계 게이트를 우회하지 않는다', t => {
  const f = fixture(t, 'design'), { work } = workFor(f, 'design');
  delete f.draft.documentation;
  refresh(f); publish(f.request, f.envelope, f.current, f.inputPolicy, f.policy);
  const projection = preparePublicationAcceptance(f.request, f.envelope, f.current, f.inputPolicy, f.policy).workDocuments;
  const result = preparePlanningWorkerDocuments(work, 'design', projection);
  assert.equal(result.status, 'blocked'); assert.deepEqual(result.documents, []);
  assert.match(result.problems.join('\n'), /구성 요소|기능 정의|업무 규칙/);
});
