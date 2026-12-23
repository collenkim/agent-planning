import assert from 'node:assert/strict';
import test from 'node:test';
import { readPlanTrace, verifyDraft, publish, preparePublicationAcceptance } from '../src/index.js';
import { publicationFixture } from './planning-fixture.js';

test('보관한 계획의 요청과 초안, 작업별 테스트 연결을 대조한다', t => {
  const { request, draft, inputPolicy, envelope, current, policy } = publicationFixture(t);
  const report = verifyDraft(request, draft, inputPolicy);
  const trace = readPlanTrace(request, report);
  assert.equal(trace.resultId, null);
  assert.equal(trace.trace[0].acceptance[0].tasks[0].tests[0].id, 'TC-1');
  assert.throws(() => readPlanTrace({ ...request, requestId: 'another' }, report));
  assert.throws(() => readPlanTrace(request, { ...report, traceVersion: 2 }));
  assert.throws(() => readPlanTrace(request, { ...report, trace: [] }));
  assert.throws(() => readPlanTrace(request, { ...report, draft: { ...draft, assumptions: ['변경'] } }));
  for (const status of ['needs-context', 'needs-decision']) {
    const pending = verifyDraft(request, { ...draft, status, questions: [{ id: 'Q1', question: '범위는?', reason: '미정' }] }, inputPolicy);
    assert.deepEqual(readPlanTrace(request, pending), { status, questions: ['Q1'], trace: [], resultId: null });
  }
  publish(request, envelope, current, inputPolicy, policy);
  const accepted = preparePublicationAcceptance(request, envelope, current, inputPolicy, policy);
  assert.equal(readPlanTrace(request, accepted).resultId, envelope.resultId);
  assert.throws(() => readPlanTrace(request, { ...accepted, result: { ...accepted.result, requestId: 'other' } }));
});
