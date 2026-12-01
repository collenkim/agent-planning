import { executionCapabilities } from '@code-agent/worker-runtime';
import { artifactCapabilities } from '@code-agent/worker-contracts/artifacts';
import { z } from 'zod';
import {
  BindingSchema, IdentifierSchema, ContractError, contentHash, sameBinding,
  newDeliveryState, prepareDelivery, type DeliveryState, type AcceptanceProposal,
} from '@code-agent/worker-contracts';
import * as v1 from './contracts-v1.js';
import { planningCapabilities } from './planning-schema.js';

export { ArtifactSchema, type Artifact } from './contracts-v1.js';
export { ContractError, assertCurrentDelivery } from '@code-agent/worker-contracts';
export const PlanningRequestV1Schema = v1.PlanningRequestSchema;
export const PlanningResultV1Schema = v1.PlanningResultSchema;
export const PlanningRequestV2Schema = v1.PlanningRequestSchema.extend({
  schemaVersion: z.literal(2), requestId: IdentifierSchema, projectId: IdentifierSchema, binding: BindingSchema,
});
export const PlanningResultV2Schema = v1.PlanningResultSchema.extend({
  schemaVersion: z.literal(2), requestId: IdentifierSchema, projectId: IdentifierSchema,
  resultId: IdentifierSchema, binding: BindingSchema,
});
export const PlanningRequestSchema = z.discriminatedUnion('schemaVersion', [PlanningRequestV1Schema, PlanningRequestV2Schema]);
export const PlanningResultSchema = z.discriminatedUnion('schemaVersion', [PlanningResultV1Schema, PlanningResultV2Schema]);
export type PlanningRequest = z.infer<typeof PlanningRequestSchema>;
export type PlanningResult = z.infer<typeof PlanningResultSchema>;
export type PlanningRequestV2 = z.infer<typeof PlanningRequestV2Schema>;
export type PlanningResultV2 = z.infer<typeof PlanningResultV2Schema>;

function legacyRequest(request: PlanningRequestV2): v1.PlanningRequest {
  const { binding: _binding, schemaVersion: _version, ...payload } = request;
  return v1.validateRequest({ ...payload, schemaVersion: 1 });
}
export function validateRequest(value: unknown): PlanningRequest {
  const request = PlanningRequestSchema.parse(value);
  if (request.schemaVersion === 1) return v1.validateRequest(request);
  legacyRequest(request);
  if (request.binding.subject.kind !== 'planning' || request.binding.subject.phase !== request.phase) {
    throw new ContractError('binding-mismatch', '요청의 역할과 검토 대상 연결을 확인하세요.');
  }
  return request;
}
export function requestHash(value: unknown): string {
  const request = validateRequest(value);
  return request.schemaVersion === 1 ? v1.requestHash(request) : contentHash(request);
}
export function validateResult(input: unknown, output: unknown): PlanningResult {
  const request = validateRequest(input);
  const result = PlanningResultSchema.parse(output);
  if (request.schemaVersion === 1 && result.schemaVersion === 1) return v1.validateResult(request, result);
  if (request.schemaVersion !== 2 || result.schemaVersion !== 2) {
    throw new ContractError('unsupported-handoff-version', '요청과 결과의 계약 버전이 다릅니다.');
  }
  if (request.requestId !== result.requestId || request.projectId !== result.projectId ||
      request.phase !== result.phase ||
      !sameBinding(request.binding, result.binding)) {
    throw new ContractError('binding-mismatch', '결과가 요청의 프로젝트·배정·대상에 연결되지 않았습니다.');
  }
  if (result.inputHash !== requestHash(request)) {
    throw new ContractError('input-mismatch', '결과가 현재 요청 전체의 해시와 일치하지 않습니다.');
  }
  // v1의 산출물·질문·판정 검사를 유지한다. 외부 v2 해시는 위에서 별도로 확인한다.
  const legacyInput = legacyRequest(request);
  const { binding: _binding, projectId: _project, resultId: _result, schemaVersion: _version, ...payload } = result;
  v1.validateResult(legacyInput, { ...payload, schemaVersion: 1, inputHash: v1.requestHash(legacyInput) });
  return result;
}
function deliveryIdentity(value: unknown) {
  const request = validateRequest(value);
  if (request.schemaVersion !== 2) {
    throw new ContractError('unsupported-handoff-version', '수신 검사는 배정 정보가 있는 v2 계약만 지원합니다.');
  }
  return {
    worker: 'agent-planning' as const, requestVersion: 2 as const,
    projectId: request.projectId, requestId: request.requestId,
    inputHash: requestHash(request), binding: request.binding,
  };
}
/** 배정 시 호출자가 생성·저장한다. 수신마다 요청에서 상태를 다시 만들면 안 된다. */
export function createDeliveryState(request: unknown, revision = 0): DeliveryState {
  return newDeliveryState(deliveryIdentity(request), revision);
}
/** 현재 배정 상태와 대조한 저장 제안이며, 파일 저장이나 단계 승인이 아니다. */
export function prepareAcceptance(input: unknown, output: unknown, current: unknown): AcceptanceProposal {
  const identity = deliveryIdentity(input);
  const result = validateResult(input, output);
  if (result.schemaVersion !== 2) throw new ContractError('unsupported-handoff-version', 'v2 결과가 필요합니다.');
  return prepareDelivery(identity, { resultId: result.resultId, resultHash: contentHash(result) }, current);
}
export const capabilities = {
  ...v1.capabilities,
  integrations: { ...v1.capabilities.integrations, codeAgent: true },
  codeAgent: { roles: ['analysis', 'design', 'plan'], optIn: true, nativeGates: true, automaticApproval: false, externalCritic: false },
  modelExecution: true, execution: executionCapabilities,
  requestVersions: [1, 2], resultVersions: [1, 2], acceptanceVersions: [2],
  deliveryStateVersion: 1,
  artifactVerification: artifactCapabilities,
  planning: planningCapabilities,
  commands: [...v1.capabilities.commands, 'prepare-acceptance', 'verify-request', 'verify-result', 'prepare-verified-acceptance', 'preflight', 'execute', 'verify-draft', 'verify-execution', 'publish', 'prepare-dispatch', 'verify-publication', 'prepare-publication-acceptance'],
} as const;
