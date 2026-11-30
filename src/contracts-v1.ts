import { createHash } from 'node:crypto';
import { z } from 'zod';

const text = z.string().trim().min(1);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const repoPath = text.refine(value =>
  !value.includes('\\') && !value.includes(':') && !value.startsWith('/') &&
  !/[\x00-\x1f]/.test(value) && value.split('/').every(part => part !== '' && part !== '.' && part !== '..'),
  '저장소 기준 상대 경로를 슬래시로 적어야 합니다.',
);

// 형식만 확인한다. 파일을 읽거나 접근 권한을 부여하지 않는다.
export const ArtifactSchema = z.strictObject({
  id: text, projectId: text,
  kind: z.enum(['request', 'policy', 'contract', 'code', 'requirements', 'design', 'plan', 'test-spec', 'verification', 'diff']),
  path: repoPath, revision: text, sha256: digest,
});
export type Artifact = z.infer<typeof ArtifactSchema>;
const QuestionSchema = z.strictObject({ id: text, question: text, reason: text });

export const PlanningRequestSchema = z.strictObject({
  schema: z.literal('agent-planning.request'), schemaVersion: z.literal(1),
  requestId: text, projectId: text,
  phase: z.enum(['requirements', 'design', 'plan']),
  sourceRequest: z.string().refine(value => value.trim().length > 0),
  scope: z.strictObject({ include: z.array(text).min(1), exclude: z.array(text), preserve: z.array(text) }),
  artifacts: z.array(ArtifactSchema),
});
export const PlanningResultSchema = z.strictObject({
  schema: z.literal('agent-planning.result'), schemaVersion: z.literal(1),
  requestId: text, inputHash: digest, phase: z.enum(['requirements', 'design', 'plan']),
  status: z.enum(['ready', 'needs-context', 'needs-decision']),
  artifacts: z.array(ArtifactSchema), questions: z.array(QuestionSchema),
});
export type PlanningRequest = z.infer<typeof PlanningRequestSchema>;
export type PlanningResult = z.infer<typeof PlanningResultSchema>;

export function validateRequest(value: unknown): PlanningRequest {
  const request = PlanningRequestSchema.parse(value);
  if (new Set(request.artifacts.map(item => item.id)).size !== request.artifacts.length) {
    throw new Error('참조 ID가 중복됐습니다.');
  }
  return request;
}

export function requestHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(validateRequest(value))).digest('hex');
}

export function validateResult(input: unknown, output: unknown): PlanningResult {
  const request = validateRequest(input);
  const result = PlanningResultSchema.parse(output);
  if (result.requestId !== request.requestId || result.phase !== request.phase || result.inputHash !== requestHash(request)) {
    throw new Error('결과가 현재 요청에 연결되지 않았습니다.');
  }
  for (const entries of [result.artifacts, result.questions]) {
    if (new Set(entries.map(item => item.id)).size !== entries.length) throw new Error('결과 ID가 중복됐습니다.');
  }
  if (result.artifacts.some(item => item.projectId !== request.projectId)) throw new Error('배정된 프로젝트의 산출물이 아닙니다.');
  const required: Record<PlanningRequest['phase'], Artifact['kind'][]> = {
    requirements: ['requirements'], design: ['design'], plan: ['plan', 'test-spec'],
  };
  if (result.status === 'ready') {
    if (result.questions.length || required[request.phase].some(kind => !result.artifacts.some(item => item.kind === kind))) {
      throw new Error('ready 결과에는 단계별 산출물과 질문 해소가 필요합니다.');
    }
  } else if (!result.questions.length) throw new Error('대기 사유를 질문으로 반환해야 합니다.');
  return result;
}

export const capabilities = {
  schema: 'agent-planning.capabilities', schemaVersion: 1,
  roles: ['requirements', 'design', 'plan'],
  commands: ['capabilities', 'validate-request', 'validate-result'],
  validation: 'contract-only', modelExecution: false,
  integrations: { masterAgent: false, codeAgent: false, agentKnowledge: false, agentReview: false },
} as const;
