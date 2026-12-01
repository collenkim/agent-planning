import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute, sep } from 'node:path';
import { contentHash } from '@code-agent/worker-contracts';
import { captureContext } from '@code-agent/worker-runtime';
import { createDeliveryState, requestHash, planningJob, publish, preparePublicationAcceptance, assertCurrentDelivery } from '../../dist/src/index.js';

// 모델과 기존 프로젝트를 호출하지 않는 합성 봉투 예제다. 모델 실행 출처의 증명이 아니다.
const root = fs.mkdtempSync(join(tmpdir(), 'planning-publication-example-'));
try {
  fs.mkdirSync(join(root, 'out'));
  const request = JSON.parse(fs.readFileSync(new URL('../v2/request.json', import.meta.url), 'utf8'));
  request.phase = 'requirements'; request.binding.subject.phase = 'requirements'; request.artifacts = [];
  const policy = { schema: 'agent-worker.artifact-policy', schemaVersion: 1, requestHash: requestHash(request),
    limits: { maxFileBytes: 65536, maxTotalBytes: 262144 },
    projects: [{ projectId: request.projectId, root, inputs: [], outputs: [] }] };
  const draft = { schema: 'agent-planning.draft', schemaVersion: 2, phase: 'requirements', status: 'ready',
    questions: [], assumptions: [], requirements: [{ id: 'R1', title: '주문 취소', sourceQuotes: [request.sourceRequest],
      description: '본인 소유의 취소 가능한 주문을 취소한다.',
      acceptance: [{ id: 'AC-R1-1', given: '본인 소유의 취소 가능한 주문', when: '취소 요청', then: '취소 상태 반환' }] }],
    decisions: [], plan: null, testCases: [], documentation: { schemaVersion: 1,
      requirements: [{ requirement: 'R1', data: '주문 소유자와 상태', interfaces: '주문 취소 요청', existingCode: '기존 주문 취소 처리의 변경 범위를 설계에서 확인한다.' }],
      design: null, reproduction: null } };
  const context = captureContext(requestHash(request), [], policy, 65536);
  const envelope = { schema: 'agent-planning.execution', schemaVersion: 2,
    requestId: request.requestId, projectId: request.projectId, resultId: 'synthetic-demo-run',
    inputHash: requestHash(request), binding: request.binding, verification: context.verification,
    origin: 'model', modelCalled: true,
    execution: { runId: 'synthetic-demo-run', host: 'codex', requestedModel: 'synthetic-model', hostVersion: '0.172.0',
      sessionId: 'synthetic-session', turnId: 'synthetic-turn', startedAt: '2026-12-01T00:00:00Z', finishedAt: '2026-12-01T00:00:01Z',
      promptHash: contentHash(planningJob(request, context.documents)), outputHash: contentHash(draft), exitCode: 0,
      usage: { inputTokens: null, outputTokens: null } }, draft, draftHash: contentHash(draft), publication: 'pending' };
  const publicationPolicy = { schema: 'agent-planning.publication-policy', schemaVersion: 1,
    requestHash: requestHash(request), executionHash: contentHash(envelope), projectId: request.projectId,
    root, directory: 'out', revision: 'synthetic-publication-1', limits: { maxFileBytes: 65536, maxTotalBytes: 262144 } };
  const current = createDeliveryState(request);
  const result = publish(request, envelope, current, policy, publicationPolicy);
  const repeat = publish(request, envelope, current, policy, publicationPolicy);
  if (contentHash(result) !== contentHash(repeat) || current.status !== 'pending') throw new Error('예제 결과 불일치');
  const proposal = preparePublicationAcceptance(request, envelope, current, policy, publicationPolicy);
  assertCurrentDelivery(current, proposal.expectedRevision, proposal.expectedStateHash);
  // 예제는 실제 업무 상태를 저장하지 않는다. 저장됐다고 가정한 별도 값으로 중복 수신을 확인한다.
  let duplicateRejected = false;
  try { preparePublicationAcceptance(request, envelope, proposal.nextState, policy, publicationPolicy); }
  catch (error) { if (error.code !== 'duplicate-result') throw error; duplicateRejected = true; }
  if (!duplicateRejected) throw new Error('중복 수신 차단 실패');
  process.stdout.write(JSON.stringify({ status: 'PASS', synthetic: true, actualModelCalled: false,
    artifactKinds: result.result.artifacts.map(artifact => artifact.kind), acceptance: result.acceptance,
    callerState: current.status, repeatIdentical: true, proposedState: proposal.nextState.status, duplicateRejected,
    preparedDocumentFiles: proposal.workDocuments.documents.map(document => document.file) }) + '\n');
} finally {
  const delta = relative(tmpdir(), root);
  if (!delta || isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep) || !delta.startsWith('planning-publication-example-')) throw new Error('임시 경로 오류');
  fs.rmSync(root, { recursive: true, force: true });
}
