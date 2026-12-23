import test from 'node:test';
import assert from 'node:assert/strict';
import { publicationFixture, readyDraft } from './planning-fixture.js';
import { requestHash } from '../src/contracts.js';
import { verifyDraft } from '../src/execution.js';
import { coverageQuestions } from '../src/coverage-questions.js';

test('성공 사례만 있는 계획에서 거부와 잔액 보존을 묻고 연결된 근거로만 해소한다', () => {
  const draft = readyDraft(), requirement = draft.requirements[0];
  requirement.sourceQuotes = ['본인만 취소 가능, 거부 시 잔액 유지'];
  const questions = () => coverageQuestions(draft).reviewQuestions;
  const original = structuredClone(draft);
  assert.ok(questions().some(q => q.question.includes('권한이 없는')));
  assert.ok(questions().some(q => q.question.includes('잔액 유지')));
  assert.deepEqual(draft, original);
  const id = 'AC-R1-2';
  requirement.acceptance.push({ id, given: '타인 주문', when: '취소 요청', then: '거부하고 잔액 유지' });
  draft.plan!.tasks[0].acceptance.push(id);
  assert.ok(questions().length > 0);
  assert.ok(questions().every(q => q.missing === 'test' && q.criterionIds.includes(id)));
  const tc = { ...draft.testCases[0], id: 'TC-2', category: 'failure' as const,
    preconditions: '타인 주문', expected: '거부하고 잔액 유지' };
  draft.testCases.push(tc);
  assert.ok(questions().length > 0);
  tc.acceptance = [id];
  tc.expected = '거부하고 주문 상태 유지';
  assert.equal(questions().length, 1);
  assert.match(questions()[0].question, /잔액 유지/);
  tc.expected = '거부하고 잔액 유지';
  assert.deepEqual(questions(), []);
});

test('단계별로 원문에 있는 경계와 회귀 조건만 질문한다', () => {
  const draft = readyDraft('requirements'), r = draft.requirements[0];
  r.sourceQuotes = ['최대 5개, 기존 형식 호환, 최대 5개'];
  const questions = () => coverageQuestions(draft).reviewQuestions;
  assert.deepEqual(questions().map(q => q.category), ['boundary', 'regression']);
  r.acceptance[0].then = '기존 형식 호환, 최소 5개';
  assert.deepEqual(questions().map(q => q.category), ['boundary']);
  r.acceptance[0].then = '기존 형식 호환, 최대 15개';
  assert.deepEqual(questions().map(q => q.category), ['boundary']);
  r.acceptance[0].then = '기존 형식 호환, 최대 5개';
  assert.deepEqual(questions(), []);
  draft.status = 'needs-context';
  r.sourceQuotes = ['거부'];
  assert.deepEqual(questions(), []);
});

test('특별한 조건 없는 정상 계획에는 추가 유형을 강제하지 않는다', () => {
  assert.deepEqual(coverageQuestions(readyDraft()), { reviewQuestions: [], reviewQuestionsTruncated: false });
});

test('검증 응답에서 조건별 질문과 원문 위치를 표시하며 초안 상태를 유지한다', t => {
  const f = publicationFixture(t);
  const source = '본인만 취소 가능, 거부 시 잔액 유지';
  f.request.sourceRequest = source;
  f.inputPolicy.requestHash = requestHash(f.request);
  f.draft.requirements[0].sourceQuotes = [source];
  const result = verifyDraft(f.request, f.draft, f.inputPolicy);
  assert.equal(result.draft.status, 'ready');
  assert.deepEqual(result.draft.questions, []);
  assert.deepEqual(result.reviewQuestions.map(q => [q.requirement, q.quoteIndex, q.clause, q.missing]), [
    ['R1', 0, '본인만 취소 가능', 'acceptance'], ['R1', 0, '거부 시 잔액 유지', 'acceptance'],
  ]);
});

test('긴 원문은 검토 질문 상한과 초과 여부를 함께 알린다', () => {
  const draft = readyDraft();
  draft.requirements[0].sourceQuotes = [Array.from({ length: 65 }, (_, n) => '최대 ' + (n + 1) + '개').join(', ')];
  const result = coverageQuestions(draft);
  assert.equal(result.reviewQuestions.length, 64);
  assert.equal(result.reviewQuestionsTruncated, true);
});
