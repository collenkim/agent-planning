import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { assertCurrentDelivery, ContractError, contentHash, DigestSchema, IdentifierSchema, prepareDelivery } from '@code-agent/worker-contracts';
import { ArtifactError, ArtifactPolicySchema, safeArtifactPath } from '@code-agent/worker-contracts/artifacts';
import { RuntimeError } from '@code-agent/worker-runtime';
import { createDeliveryState, requestHash, validateResult } from './contracts.js';
import { currentRequest, verifyExecution } from './execution.js';
import { renderDocuments } from './render.js';
import { PlanningError } from './planning-schema.js';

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

/** 호출자가 고정한 입력·최신 배정·별도 쓰기 정책으로 새 묶음만 발행한다. 상태 수락은 호출자의 책임이다. */
export function publish(input: unknown, output: unknown, current: unknown, inputPolicy: unknown, policyValue: unknown) {
  const request = currentRequest(input);
  const parsed = PublicationPolicySchema.safeParse(policyValue);
  if (!parsed.success) return fail('publication-policy-invalid');
  const policy = parsed.data;
  const envelope = verifyExecution(request, output, inputPolicy), envelopeHash = contentHash(envelope);
  if (policy.requestHash !== requestHash(request) || policy.executionHash !== envelopeHash || policy.projectId !== request.projectId) fail('publication-policy-invalid');
  const inputRoot = ArtifactPolicySchema.parse(inputPolicy).projects.find(project => project.projectId === request.projectId)?.root;
  if (!inputRoot || relative(resolve(inputRoot), resolve(policy.root)) !== '') fail('publication-policy-invalid');
  // 파일을 쓰기 전에 취소·교체·수신 완료 배정을 거부한다. 호출자가 보유한 현재 슬롯의 스냅샷이어야 한다.
  const proposal = prepareDelivery(createDeliveryState(request).identity,
    { resultId: envelope.resultId, resultHash: envelopeHash }, current);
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
