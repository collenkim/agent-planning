import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { BindingSchema, ContractError, contentHash, DigestSchema, IdentifierSchema } from '@code-agent/worker-contracts';
import { FileArtifactSchema } from '@code-agent/worker-contracts/artifacts';
import { captureContext, executeJson, hostConfig, RuntimeError, type HostResult } from '@code-agent/worker-runtime';
import { validateRequest, validateResult, requestHash } from './contracts.js';
import { PlanningDraftSchema, PlanningDocumentationSchema, PlanningError } from './planning-schema.js';
import { evaluateDraft, missingInputs, readinessDraft, traceOf } from './planning-policy.js';
import { coverageQuestions } from './coverage-questions.js';

export { PlanningDraftSchema, type PlanningDraft } from './planning-schema.js';
const count = z.number().int().min(0).nullable();
const ExecutionSchema = z.strictObject({
  runId: IdentifierSchema, host: z.enum(['codex', 'claude']), requestedModel: IdentifierSchema,
  hostVersion: IdentifierSchema, sessionId: IdentifierSchema, turnId: IdentifierSchema.nullable(),
  startedAt: z.iso.datetime(), finishedAt: z.iso.datetime(), promptHash: DigestSchema, outputHash: DigestSchema,
  exitCode: z.literal(0), usage: z.strictObject({ inputTokens: count, outputTokens: count }),
});
const verifiedArtifact = FileArtifactSchema.extend({ bytes: z.number().int().min(0) });
const VerificationSchema = z.strictObject({ schema: z.literal('agent-worker.artifact-verification'), schemaVersion: z.literal(1),
  requestHash: DigestSchema, policyHash: DigestSchema, inputs: z.array(verifiedArtifact), outputs: z.array(verifiedArtifact) });
export const PlanningExecutionSchema = z.strictObject({
  schema: z.literal('agent-planning.execution'), schemaVersion: z.literal(2),
  requestId: IdentifierSchema, projectId: IdentifierSchema, resultId: IdentifierSchema,
  inputHash: DigestSchema, binding: BindingSchema, verification: VerificationSchema,
  origin: z.enum(['model', 'input-check']), modelCalled: z.boolean(), execution: ExecutionSchema.nullable(),
  draft: PlanningDraftSchema, draftHash: DigestSchema, publication: z.literal('pending'),
});
export type PlanningExecution = z.infer<typeof PlanningExecutionSchema>;
export function currentRequest(input: unknown) {
  const request = validateRequest(input);
  if (request.schemaVersion !== 2) throw new ContractError('unsupported-handoff-version', '계획 실행과 발행에는 v2 요청이 필요합니다.');
  return request;
}
export function planningJob(request: ReturnType<typeof currentRequest>, documents: ReturnType<typeof captureContext>['documents'], numbered = true) {
  const role = readFileSync(new URL('../../roles/' + request.phase + '.md', import.meta.url), 'utf8');
  const policy = readFileSync(new URL('../../roles/planning-policy.md', import.meta.url), 'utf8');
  const guide = numbered ? '\n짧은 문서에서 제공되는 보조 표 lines는 줄 번호와 해당 줄의 전체 원문이다. 인용할 때 artifactId는 문서 id를 사용하고 quote에는 줄 번호 없이 text를 공백까지 그대로 복사한다. 앞 단계 초안의 requirements와 decisions는 재작성하지 않는다.' : '';
  const inputs = numbered ? documents.map(({ text, ...ref }) => ({
    ...ref, text, ...(text.length <= 8192 ? { lines: text.replace(/\r\n?/g, '\n').split('\n').map((line, index) => ({ line: index + 1, text: line })) } : {}),
  })) : documents;
  return { instructions: role + '\n\n' + policy + guide, input: { request, documents: inputs },
    // 저장된 v2는 생략을 허용하지만 새 호스트 출력은 모든 속성을 명시한다. 상세 문서가 없으면 null이다.
    outputSchema: z.toJSONSchema(PlanningDraftSchema.extend({ documentation: PlanningDocumentationSchema.nullable() }), { target: 'draft-7' }) };
}
export function verifyDraft(input: unknown, value: unknown, policy: unknown) {
  const request = currentRequest(input);
  const captured = captureContext(requestHash(request), request.artifacts, policy, 1024 * 1024);
  const draft = evaluateDraft(request, value, captured.documents);
  return { draft, draftHash: contentHash(draft), verification: captured.verification, traceVersion: 1, trace: traceOf(draft),
    ...coverageQuestions(draft) };
}

// 보관한 검증 응답의 연결만 대조한다. 원본 파일 재검사와 수신 승인은 별도다.
export function readPlanTrace(input: unknown, saved: unknown) {
  const request = currentRequest(input);
  const report = z.object({
    traceVersion: z.literal(1), trace: z.array(z.unknown()), draft: PlanningDraftSchema,
    draftHash: DigestSchema, verification: z.object({ requestHash: DigestSchema }),
    result: z.unknown().optional(),
  }).parse(saved);
  const trace = traceOf(report.draft);
  const { status, questions } = report.draft;
  const incomplete = !report.draft.plan || !trace.length ||
    trace.some(r => r.acceptance.some(a => !a.tasks.length || a.tasks.some(t => !t.tests.length)));
  if (request.phase !== 'plan' || report.draft.phase !== 'plan' ||
      (status === 'ready' ? incomplete || questions.length > 0 : !questions.length) ||
      requestHash(request) !== report.verification.requestHash ||
      contentHash(report.draft) !== report.draftHash || contentHash(report.trace) !== contentHash(trace) ||
      new Set(trace.map(r => r.requirement)).size !== trace.length) {
    throw new PlanningError('planning-execution-mismatch');
  }
  const result = report.result === undefined ? null : validateResult(request, report.result);
  if (result && (result.schemaVersion !== 2 || result.status !== status)) {
    throw new PlanningError('planning-execution-mismatch');
  }
  return { status, questions: questions.map(q => q.id), trace: status === 'ready' ? trace : [], resultId: result?.resultId ?? null };
}
/** JSON만으로 실행 출처를 인증하지 않는다. 호출자가 직접 실행해 받은 봉투를 대조한다. */
export function verifyExecution(input: unknown, value: unknown, policy: unknown): PlanningExecution {
  const request = currentRequest(input);
  const parsed = PlanningExecutionSchema.safeParse(value);
  const mismatch = (): never => { throw new PlanningError('planning-execution-mismatch'); };
  if (!parsed.success) return mismatch();
  const envelope = parsed.data, hash = requestHash(request);
  if (envelope.requestId !== request.requestId || envelope.projectId !== request.projectId || envelope.inputHash !== hash ||
      contentHash(envelope.binding) !== contentHash(request.binding)) mismatch();
  const captured = captureContext(hash, request.artifacts, policy, 1024 * 1024);
  const draft = evaluateDraft(request, envelope.draft, captured.documents);
  if (envelope.draftHash !== contentHash(draft) || contentHash(envelope.verification) !== contentHash(captured.verification)) mismatch();
  if (envelope.origin === 'model') {
    const execution = envelope.execution;
    if (!envelope.modelCalled || !execution || missingInputs(request, captured.documents).length || execution.runId !== envelope.resultId ||
        (execution.promptHash !== contentHash(planningJob(request, captured.documents)) &&
         execution.promptHash !== contentHash(planningJob(request, captured.documents, false))) || execution.outputHash !== contentHash(draft) ||
        Date.parse(execution.finishedAt) < Date.parse(execution.startedAt) || (execution.host === 'codex' && !execution.turnId)) mismatch();
  } else if (envelope.modelCalled || envelope.execution || !missingInputs(request, captured.documents).length ||
      contentHash(draft) !== contentHash(readinessDraft(request, captured.documents))) mismatch();
  return envelope;
}
export async function execute(input: unknown, policy: unknown, configValue: unknown, signal?: AbortSignal): Promise<PlanningExecution> {
  const request = currentRequest(input), config = hostConfig(configValue);
  if (signal?.aborted) throw new RuntimeError('host-cancelled');
  const hash = requestHash(request);
  const captured = captureContext(hash, request.artifacts, policy, config.maxPromptBytes);
  let host: HostResult | null = null;
  let output: unknown;
  if (missingInputs(request, captured.documents).length) output = readinessDraft(request, captured.documents);
  else {
    // 줄 번호 표 때문에 기존 입력이 한도를 넘을 때는 검증된 원문 형식을 유지한다.
    const job = planningJob(request, captured.documents);
    const bytes = Buffer.byteLength(JSON.stringify(job.input)) + Buffer.byteLength(job.instructions) + Buffer.byteLength(JSON.stringify(job.outputSchema));
    host = await executeJson(config, bytes <= config.maxPromptBytes ? job : planningJob(request, captured.documents, false), signal);
    output = host.output;
  }
  const draft = evaluateDraft(request, output, captured.documents);
  return { schema: 'agent-planning.execution', schemaVersion: 2,
    requestId: request.requestId, projectId: request.projectId, resultId: host?.execution.runId ?? randomUUID(),
    inputHash: hash, binding: request.binding, verification: captured.verification,
    origin: host ? 'model' : 'input-check', modelCalled: host !== null, execution: host?.execution ?? null,
    draft, draftHash: contentHash(draft), publication: 'pending' };
}
