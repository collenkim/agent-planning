import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { assertCurrentDelivery, ContractError, contentHash, DigestSchema, IdentifierSchema } from '@code-agent/worker-contracts';
import { ArtifactError, ArtifactPolicySchema, safeArtifactPath, verifyArtifactSets } from '@code-agent/worker-contracts/artifacts';
import { RuntimeError } from '@code-agent/worker-runtime';
import { prepareAcceptance, requestHash, validateResult } from './contracts.js';
import { currentRequest, PlanningExecutionSchema, verifyExecution } from './execution.js';
import { renderDocuments, renderWorkDocuments } from './render.js';
import { PlanningError } from './planning-schema.js';
import { traceOf } from './planning-policy.js';
import { coverageQuestions } from './coverage-questions.js';

export const PublicationPolicySchema = z.strictObject({
  schema: z.literal('agent-planning.publication-policy'), schemaVersion: z.literal(1),
  requestHash: DigestSchema, executionHash: DigestSchema, projectId: IdentifierSchema,
  root: z.string().refine(isAbsolute), directory: z.string().refine(value => safeArtifactPath(value) &&
    !value.split('/').some(part => /^\.(?:git|code-agent|agents|codex|claude)$/i.test(part))),
  revision: IdentifierSchema,
  limits: z.strictObject({ maxFileBytes: z.number().int().min(1).max(1024 * 1024),
    maxTotalBytes: z.number().int().min(1).max(8 * 1024 * 1024) }),
});
export type PublicationPolicy = z.infer<typeof PublicationPolicySchema>;
const fail = (code: ConstructorParameters<typeof PlanningError>[0]): never => { throw new PlanningError(code); };
function directory(path: string) {
  const stat = fs.lstatSync(path, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || relative(path, fs.realpathSync.native(path)) !== '') fail('publication-policy-invalid');
  return stat;
}
function existingParents(root: string, target: string) {
  const delta = relative(root, target);
  if (!delta || isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep) || root === parse(root).root) fail('publication-policy-invalid');
  const snapshot = [{ path: root, stat: directory(root) }];
  let path = root;
  for (const part of delta.split(sep)) { path = join(path, part); snapshot.push({ path, stat: directory(path) }); }
  return () => {
    for (const item of snapshot) {
      const now = directory(item.path);
      if (now.dev !== item.stat.dev || now.ino !== item.stat.ino) fail('publication-policy-invalid');
    }
  };
}
const encode = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const sha = (content: string) => createHash('sha256').update(content).digest('hex');

// 디스크를 읽지 않고 예상 묶음을 계산한다. 현재 배정 검사를 파일 접근보다 먼저 수행할 수 있다.
function publicationLayout(input: unknown, output: unknown, inputPolicy: unknown, policyValue: unknown) {
  const request = currentRequest(input);
  const parsed = PublicationPolicySchema.safeParse(policyValue);
  if (!parsed.success) return fail('publication-policy-invalid');
  const policy = parsed.data;
  const parsedEnvelope = PlanningExecutionSchema.safeParse(output);
  if (!parsedEnvelope.success) return fail('planning-execution-mismatch');
  const envelope = parsedEnvelope.data, envelopeHash = contentHash(envelope);
  if (policy.requestHash !== requestHash(request) || policy.executionHash !== envelopeHash || policy.projectId !== request.projectId) fail('publication-policy-invalid');
  const inputRoot = ArtifactPolicySchema.parse(inputPolicy).projects.find(project => project.projectId === request.projectId)?.root;
  if (!inputRoot || relative(resolve(inputRoot), resolve(policy.root)) !== '') fail('publication-policy-invalid');
  const bundle = 'planning-' + envelopeHash;
  const relativeBundle = policy.directory + '/' + bundle;
  const documents = renderDocuments(request, envelope.draft);
  const result = validateResult(request, {
    schema: 'agent-planning.result', schemaVersion: 2, requestId: request.requestId, projectId: request.projectId,
    inputHash: requestHash(request), resultId: envelope.resultId, binding: request.binding, phase: request.phase,
    status: envelope.draft.status, questions: envelope.draft.questions,
    artifacts: documents.map(document => ({ id: document.id, projectId: request.projectId, kind: document.kind,
      path: relativeBundle + '/' + document.file, revision: policy.revision, sha256: sha(document.content) })),
  });
  const files = new Map(documents.map(document => [document.file, document.content]));
  files.set('source-request.txt', request.sourceRequest);
  files.set('execution.json', encode(envelope));
  files.set('result.json', encode(result));
  const receipt = { schema: 'agent-planning.publication', schemaVersion: 1, requestHash: requestHash(request),
    executionHash: envelopeHash, publicationPolicyHash: contentHash(policy), bundle: relativeBundle,
    resultHash: contentHash(result), files: [...files].map(([path, content]) => ({ path, bytes: Buffer.byteLength(content), sha256: sha(content) })) };
  files.set('publication.json', encode(receipt));
  const sizes = [...files.values()].map(value => Buffer.byteLength(value));
  if (sizes.some(size => size > policy.limits.maxFileBytes) || sizes.reduce((a, b) => a + b, 0) > policy.limits.maxTotalBytes) fail('publication-limit');
  const root = resolve(policy.root), parent = resolve(root, policy.directory), final = join(parent, bundle);
  return { request, envelope, policy, result, receipt, files, root, parent, final, bundle };
}

/** 호출자가 고정한 입력·최신 배정·별도 쓰기 정책으로 새 묶음만 발행한다. 상태 수락은 호출자의 책임이다. */
export function publish(input: unknown, output: unknown, current: unknown, inputPolicy: unknown, policyValue: unknown) {
  const { request, envelope, result, receipt, files, root, parent, final, bundle } = publicationLayout(input, output, inputPolicy, policyValue);
  const proposal = prepareAcceptance(request, result, current);
  verifyExecution(request, envelope, inputPolicy);
  let staging: string | undefined, lock: number | undefined;
  const lockPath = join(parent, '.' + bundle + '.lock');
  let recheck: (() => void) | undefined;
  try {
    recheck = existingParents(root, parent);
    try { lock = fs.openSync(lockPath, 'wx', 0o600); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('publication-busy'); throw error; }
    const exists = fs.existsSync(final) || fs.lstatSync(final, { throwIfNoEntry: false }) !== undefined;
    if (exists) {
      directory(final);
      if (fs.readdirSync(final).sort().join('\n') !== [...files.keys()].sort().join('\n')) fail('publication-conflict');
      for (const [name, content] of files) {
        const path = join(final, name), stat = fs.lstatSync(path);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== Buffer.byteLength(content) ||
            fs.readFileSync(path, 'utf8') !== content) fail('publication-conflict');
      }
    } else {
      staging = join(parent, '.' + bundle + '-' + randomUUID());
      fs.mkdirSync(staging, { mode: 0o700 });
      for (const [name, content] of files) {
        const descriptor = fs.openSync(join(staging, name), 'wx', 0o600);
        try { fs.writeFileSync(descriptor, content, 'utf8'); fs.fsyncSync(descriptor); }
        finally { fs.closeSync(descriptor); }
      }
      // 모델 실행 이후 입력·역할·정책이 바뀌었으면 완성된 묶음도 공개하지 않는다.
      verifyExecution(request, envelope, inputPolicy); recheck();
      assertCurrentDelivery(current, proposal.expectedRevision, proposal.expectedStateHash);
      if (fs.lstatSync(final, { throwIfNoEntry: false })) fail('publication-conflict');
      fs.renameSync(staging, final); staging = undefined;
    }
    recheck();
    assertCurrentDelivery(current, proposal.expectedRevision, proposal.expectedStateHash);
    return { publication: receipt, result, acceptance: 'pending' as const,
      expectedRevision: proposal.expectedRevision, expectedStateHash: proposal.expectedStateHash };
  } catch (error) {
    if (error instanceof PlanningError || error instanceof ArtifactError || error instanceof ContractError || error instanceof RuntimeError) throw error;
    throw new PlanningError('publication-io-failed');
  } finally {
    // 자기가 만든 직계 임시 경로만 지운다. 상위 경로가 바뀌면 정리하지 않고 남긴다.
    try {
      recheck?.();
      if (staging) {
        const delta = relative(parent, staging);
        if (delta.startsWith('.' + bundle + '-') && !delta.includes(sep) && resolve(staging) === join(parent, delta)) {
          directory(staging);
          fs.rmSync(staging, { recursive: true, force: true });
        }
      }
      if (lock !== undefined) {
        const opened = fs.fstatSync(lock), actual = fs.lstatSync(lockPath);
        fs.closeSync(lock); lock = undefined;
        if (!actual.isSymbolicLink() && actual.dev === opened.dev && actual.ino === opened.ino) fs.unlinkSync(lockPath);
      }
    } finally { if (lock !== undefined) fs.closeSync(lock); }
  }
}

/** 실행 봉투에서 다시 만든 문서·메타데이터와 실제 발행 묶음 전체를 읽기 전용으로 대조한다. */
function inspectPublication(layout: ReturnType<typeof publicationLayout>, inputPolicy: unknown) {
  const { request, envelope, policy, receipt, files, root, final } = layout;
  verifyExecution(request, envelope, inputPolicy);
  let recheck: () => void;
  const checkNames = () => {
    if (fs.readdirSync(final).sort().join('\n') !== [...files.keys()].sort().join('\n')) fail('publication-conflict');
  };
  try { recheck = existingParents(root, final); checkNames(); }
  catch (error) { if (error instanceof PlanningError) throw error; return fail('publication-io-failed'); }
  // 정책의 발행 위치만 읽는다. 결과 JSON이 주장하는 경로나 해시를 허용 목록으로 삼지 않는다.
  const outputs = [...files].map(([file, content], index) => ({ id: 'publication-' + index,
    projectId: request.projectId, kind: 'contract' as const, path: receipt.bundle + '/' + file,
    revision: policy.revision, sha256: sha(content) }));
  const verification = verifyArtifactSets({ requestHash: requestHash(request), inputs: [], outputs }, {
    schema: 'agent-worker.artifact-policy', schemaVersion: 1, requestHash: requestHash(request), limits: policy.limits,
    projects: [{ projectId: request.projectId, root, inputs: [],
      outputs: outputs.map(file => ({ path: file.path, type: 'file', revision: file.revision })) }],
  });
  try { recheck(); checkNames(); }
  catch (error) { if (error instanceof PlanningError) throw error; return fail('publication-io-failed'); }
  verifyExecution(request, envelope, inputPolicy);
  return { publication: receipt, result: layout.result, draft: envelope.draft,
    envelopeHash: contentHash(envelope), verification };
}

export function verifyPublication(input: unknown, output: unknown, inputPolicy: unknown, policyValue: unknown) {
  return inspectPublication(publicationLayout(input, output, inputPolicy, policyValue), inputPolicy);
}

/** 저장하지 않는다. 호출자는 기존 문서·승인 게이트를 적용하고 최신 상태 CAS와 원자적 저장을 수행한다. */
export function preparePublicationAcceptance(input: unknown, output: unknown, current: unknown, inputPolicy: unknown, policyValue: unknown) {
  const layout = publicationLayout(input, output, inputPolicy, policyValue);
  const proposal = prepareAcceptance(layout.request, layout.result, current);
  const verified = inspectPublication(layout, inputPolicy);
  assertCurrentDelivery(current, proposal.expectedRevision, proposal.expectedStateHash);
  return { ...proposal, ...verified, traceVersion: 1, draftHash: layout.envelope.draftHash,
    trace: traceOf(verified.draft), ...coverageQuestions(verified.draft),
    workDocuments: renderWorkDocuments(layout.request, layout.envelope.draft) };
}
