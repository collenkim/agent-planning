import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { requestHash, validateRequest, validateResult, type PlanningResult } from '../src/contracts.js';

const input = () => validateRequest(JSON.parse(readFileSync(new URL('../../examples/request.json', import.meta.url), 'utf8')));
function result(): PlanningResult {
  const request = input();
  return { schema: 'agent-planning.result', schemaVersion: 1, requestId: request.requestId,
    inputHash: requestHash(request), phase: 'plan', status: 'ready', questions: [],
    artifacts: ['plan', 'test-spec'].map(kind => ({ ...request.artifacts[0], id: kind,
      kind: kind as 'plan' | 'test-spec', path: 'docs/' + kind + '.json' })) };
}
test('현재 요청에 연결된 계획·테스트 명세를 받는다', () => {
  assert.equal(validateResult(input(), result()).status, 'ready');
});
test('요구 원문이 바뀌면 이전 결과를 거절하고 원문의 공백을 보존한다', () => {
  const request = input();
  request.sourceRequest += ' ';
  assert.equal(validateRequest(request).sourceRequest, request.sourceRequest);
  assert.throws(() => validateResult(request, result()));
});
test('단계별 산출물 누락과 다른 프로젝트의 산출물을 거절한다', () => {
  const missing = result(); missing.artifacts.pop();
  assert.throws(() => validateResult(input(), missing));
  const outside = result(); outside.artifacts[0].projectId = 'other';
  assert.throws(() => validateResult(input(), outside));
});
test('미결 질문이 있으면 ready를 거절하고 질문을 가진 대기 결과를 받는다', () => {
  const pending = result();
  pending.questions = [{ id: 'Q1', question: '취소 조건은 무엇인가?', reason: '업무 정의 부족' }];
  assert.throws(() => validateResult(input(), pending));
  pending.status = 'needs-decision';
  assert.equal(validateResult(input(), pending).status, 'needs-decision');
});
test('참조 경로·중복 ID·버전·추가 필드 오류를 거절한다', () => {
  for (const path of ['../outside.md', '/absolute.md', 'C:/outside.md', 'docs\\file.md']) {
    const request = input(); request.artifacts[0].path = path;
    assert.throws(() => validateRequest(request));
  }
  const duplicate = input(); duplicate.artifacts.push(duplicate.artifacts[0]);
  assert.throws(() => validateRequest(duplicate));
  assert.throws(() => validateRequest({ ...input(), schemaVersion: 2 }));
  assert.throws(() => validateRequest({ ...input(), approved: true }));
});
