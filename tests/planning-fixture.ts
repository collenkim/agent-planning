import fs from 'node:fs';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import { contentHash } from '@code-agent/worker-contracts';
import { captureContext } from '@code-agent/worker-runtime';
import { createDeliveryState, requestHash, type PlanningRequestV2 } from '../src/contracts.js';
import { planningJob, type PlanningExecution } from '../src/execution.js';
import type { PlanningDraft } from '../src/planning-schema.js';
import type { PublicationPolicy } from '../src/publication.js';

export const source = '합성 예제: 사용자가 자신의 주문을 취소할 수 있게 한다.';
export function readyDraft(phase: PlanningDraft['phase'] = 'plan'): PlanningDraft {
  return { schema: 'agent-planning.draft', schemaVersion: 2, phase, status: 'ready', questions: [], assumptions: [], documentation: null,
    requirements: [{ id: 'R1', title: '주문 취소', sourceQuotes: [source], description: '소유자가 취소 가능한 주문을 취소한다.',
      acceptance: [{ id: 'AC-R1-1', given: '본인 주문', when: '취소 요청', then: '취소 상태 반환' }] }],
    decisions: phase === 'requirements' ? [] : [{ id: 'D1', requirements: ['R1'], decision: '소유권과 취소 가능 여부를 확인한다.',
      alternatives: ['기존 서비스 확장'], evidence: [{ artifactId: 'req-1', startLine: 1, endLine: 1, quote: '검증된 문서' }],
      risks: ['타인 주문 변경'], verification: ['권한 거부 시 변경되지 않는지 검사'] }],
    plan: phase !== 'plan' ? null : { domain: null,
      files: [{ path: 'src/order.ts', stage: 'service', operation: 'modify', from: null, purpose: '소유자 취소 처리', requirements: ['R1'] }],
      tasks: [{ id: 'T1', stage: 'service', title: '취소 처리', requirements: ['R1'], files: ['src/order.ts'], dependsOn: [], acceptance: ['AC-R1-1'] }],
      sequence: [{ step: 'service', why: '주문 처리 경계 변경' }], approach: '기존 상태 전이 확장',
      preserve: [{ item: '취소 거부 시 기존 주문 상태', how: '변경 전에 권한과 상태를 확인한다.' }],
      conventions: [], conflicts: [], reasoning: '기존 책임 범위를 유지한다.' },
    testCases: phase !== 'plan' ? [] : [{ id: 'TC-1', level: 'Unit', category: 'normal', acceptance: ['AC-R1-1'], tasks: ['T1'],
      preconditions: '본인 주문 fixture', action: '취소 요청', expected: '취소 상태', command: 'node --test tests/order.test.mjs' }] };
}

/** 모델을 부르지 않는 출판 fixture. 실제 파일·해시·봉투와 배정 계약은 그대로 검사한다. */
export function publicationFixture(t: TestContext, phase: PlanningDraft['phase'] = 'plan') {
  const root = fs.mkdtempSync(join(tmpdir(), 'planning-publication-'));
  t.after(() => {
    const delta = relative(tmpdir(), root);
    assert.ok(delta && !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const request: PlanningRequestV2 = JSON.parse(fs.readFileSync(new URL('../../examples/v2/request.json', import.meta.url), 'utf8'));
  request.phase = phase;
  if (request.binding.subject.kind === 'planning') request.binding.subject.phase = phase;
  fs.mkdirSync(join(root, 'published'));
  for (const [index, artifact] of request.artifacts.entries()) {
    artifact.path = 'input-' + index + '.md'; artifact.revision = 'fixture:1';
    const bytes = '검증된 문서\r\n한글\n';
    artifact.sha256 = createHash('sha256').update(bytes).digest('hex');
    fs.writeFileSync(join(root, artifact.path), bytes);
  }
  const inputPolicy = { schema: 'agent-worker.artifact-policy', schemaVersion: 1, requestHash: requestHash(request),
    limits: { maxFileBytes: 1024 * 1024, maxTotalBytes: 4 * 1024 * 1024 },
    projects: [{ projectId: request.projectId, root, inputs: request.artifacts.map(a => ({ path: a.path, type: 'file', revision: a.revision })), outputs: [] }] };
  const draft = readyDraft(phase);
  const captured = captureContext(requestHash(request), request.artifacts, inputPolicy, 1024 * 1024);
  const envelope: PlanningExecution = { schema: 'agent-planning.execution', schemaVersion: 2,
    requestId: request.requestId, projectId: request.projectId, resultId: 'synthetic-run',
    inputHash: requestHash(request), binding: request.binding, verification: captured.verification,
    origin: 'model', modelCalled: true,
    execution: { runId: 'synthetic-run', host: 'codex', requestedModel: 'synthetic-model', hostVersion: '0.172.0',
      sessionId: 'synthetic-session', turnId: 'synthetic-turn', startedAt: '2026-12-01T00:00:00Z', finishedAt: '2026-12-01T00:00:01Z',
      promptHash: contentHash(planningJob(request, captured.documents)), outputHash: contentHash(draft), exitCode: 0,
      usage: { inputTokens: null, outputTokens: null } },
    draft, draftHash: contentHash(draft), publication: 'pending' };
  const policy: PublicationPolicy = { schema: 'agent-planning.publication-policy', schemaVersion: 1,
    requestHash: requestHash(request), executionHash: contentHash(envelope), projectId: request.projectId,
    root, directory: 'published', revision: 'publication:1', limits: { maxFileBytes: 1024 * 1024, maxTotalBytes: 4 * 1024 * 1024 } };
  return { root, request, inputPolicy, draft, envelope, policy, current: createDeliveryState(request) };
}
