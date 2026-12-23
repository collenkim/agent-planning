import { z } from 'zod';
import { safeArtifactPath } from '@code-agent/worker-contracts/artifacts';

const text = z.string().min(1).max(16384).regex(/\S/).refine(value => !value.includes('\0'));
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
const requirementId = z.string().regex(/^R[1-9]\d*$/);
const acceptanceId = z.string().regex(/^AC-R[1-9]\d*-[1-9]\d*$/);
const taskId = z.string().regex(/^T[1-9]\d*$/);
const paths = z.string().max(1024).refine(value => safeArtifactPath(value) &&
  !value.split('/').some(part => /^\.(?:git|code-agent|agents|codex|claude)$/i.test(part)));
const refs = <T extends z.ZodType>(schema: T) => z.array(schema).min(1).max(256);
export const PlanningCitationSchema = z.strictObject({
  artifactId: id, startLine: z.number().int().min(1).max(1000000),
  endLine: z.number().int().min(1).max(1000000), quote: text,
});
const statement = z.strictObject({ text, evidence: refs(PlanningCitationSchema) });
const groundedRule = z.strictObject({
  id, requirements: refs(requirementId), condition: text, outcome: text, evidence: refs(PlanningCitationSchema),
});
const ruleSet = z.strictObject({ items: z.array(groundedRule).max(256), none: statement.nullable() });
/** 상세 문서를 만들 수 있는 근거가 있을 때만 채운다. 없는 항목을 렌더러가 추측하지 않는다. */
export const PlanningDocumentationSchema = z.strictObject({
  schemaVersion: z.literal(1),
  requirements: refs(z.strictObject({ requirement: requirementId, data: text, interfaces: text, existingCode: text })),
  design: z.strictObject({
    components: refs(statement), flow: refs(statement), api: refs(statement), data: refs(statement),
    functions: refs(z.strictObject({ requirement: requirementId, input: text, processing: text, output: text })),
    rules: ruleSet, exceptions: ruleSet,
  }).nullable(),
  reproduction: z.strictObject({ mode: z.enum(['local', 'log']), reason: text.nullable(),
    testCases: refs(z.string().regex(/^TC-[1-9]\d*$/)) }).nullable(),
});
export const PlanningDraftSchema = z.strictObject({
  schema: z.literal('agent-planning.draft'), schemaVersion: z.literal(2),
  phase: z.enum(['requirements', 'design', 'plan']),
  status: z.enum(['ready', 'needs-context', 'needs-decision']),
  questions: z.array(z.strictObject({ id, question: text, reason: text })).max(256),
  assumptions: z.array(text).max(256),
  requirements: z.array(z.strictObject({
    id: requirementId, title: text, sourceQuotes: refs(text), description: text,
    acceptance: refs(z.strictObject({ id: acceptanceId, given: text, when: text, then: text })),
  })).max(256),
  decisions: z.array(z.strictObject({
    id, requirements: refs(requirementId), decision: text, alternatives: refs(text),
    evidence: refs(PlanningCitationSchema), risks: z.array(text).max(256), verification: refs(text),
  })).max(256),
  plan: z.strictObject({
    domain: z.strictObject({ name: text, label: text, root: z.string().max(1024), directory: text }).nullable(),
    files: refs(z.strictObject({
      path: paths, stage: id, operation: z.enum(['create', 'modify', 'delete', 'move']),
      from: paths.nullable(), purpose: text, requirements: refs(requirementId),
    })),
    tasks: refs(z.strictObject({
      id: taskId, stage: id, title: text, requirements: refs(requirementId), files: refs(paths),
      dependsOn: z.array(taskId).max(256), acceptance: refs(acceptanceId),
    })),
    sequence: refs(z.strictObject({ step: id, why: text })),
    approach: text, preserve: z.array(z.strictObject({ item: text, how: text })).max(256),
    conventions: z.array(z.strictObject({ rule: text, source: text })).max(256),
    conflicts: z.array(z.strictObject({
      topic: text, level: z.enum(['필수', '권장']), docSays: text, codeSays: text, decision: text,
    })).max(256),
    reasoning: text,
  }).nullable(),
  testCases: z.array(z.strictObject({
    id: z.string().regex(/^TC-[1-9]\d*$/), level: z.enum(['Unit', 'Integration', 'E2E']),
    category: z.enum(['normal', 'failure', 'boundary', 'regression']),
    acceptance: refs(acceptanceId), tasks: refs(taskId), preconditions: text,
    action: text, expected: text, command: text,
  })).max(256),
  documentation: PlanningDocumentationSchema.nullable().optional(),
});
export type PlanningDraft = z.infer<typeof PlanningDraftSchema>;
export interface PlanningTaskIssue {
  kind: 'duplicate-owner' | 'dependency-order' | 'stage-order' | 'task-coverage';
  taskId: string;
}
export class PlanningError extends Error {
  constructor(readonly code: 'planning-draft-invalid' | 'planning-reference-invalid' | 'planning-evidence-mismatch' |
    'planning-coverage-missing' | 'planning-execution-mismatch' | 'publication-policy-invalid' |
    'publication-busy' | 'publication-conflict' | 'publication-io-failed' | 'publication-limit',
    readonly taskIssue?: PlanningTaskIssue) {
    const messages: Record<typeof code, string> = {
      'planning-draft-invalid': '계획 초안의 역할·상태·업무 형식을 확인하세요.',
      'planning-reference-invalid': '요구·기준·설계·작업·파일·테스트의 연결을 확인하세요.',
      'planning-evidence-mismatch': '원문 또는 검증한 입력 자료와 인용이 일치하지 않습니다.',
      'planning-coverage-missing': '원문·수락 기준·작업·검증 또는 보존 조건이 빠졌습니다.',
      'planning-execution-mismatch': '실행 봉투가 현재 요청·정책·역할·초안과 일치하지 않습니다.',
      'publication-policy-invalid': '발행 대상·경로·요청·실행 해시와 허용 범위를 확인하세요.',
      'publication-busy': '같은 산출물 묶음을 다른 호출이 발행 중입니다.',
      'publication-conflict': '이미 존재하는 산출물 묶음이 이번 결과와 다릅니다.',
      'publication-io-failed': '산출물 발행에 실패했습니다. 호출자의 발행 위치와 권한을 확인하세요.',
      'publication-limit': '발행 파일 또는 전체 묶음이 크기 한도를 넘습니다.',
    };
    super(messages[code]); this.name = 'PlanningError';
  }
}
export const planningCapabilities = {
  traceVersions: [1],
  draftVersions: [2], executionVersions: [2], publicationVersion: 1,
  traceability: ['source-quotes', 'requirements', 'acceptance', 'tasks', 'files', 'test-cases'],
  advisoryReviewQuestions: true,
  publication: 'caller-authorized-immutable-bundle', stateWrites: false, liveQualityValidated: false,
  publicationAcceptance: 'execution-and-complete-bundle',
  documentationVersions: [1], workDocumentProjectionVersion: 1,
} as const;
