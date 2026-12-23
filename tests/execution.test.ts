import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ArtifactError, type ArtifactPolicy } from '@code-agent/worker-contracts/artifacts';
import { ContractError, contentHash } from '@code-agent/worker-contracts';
import { captureContext, RuntimeError, type HostConfig } from '@code-agent/worker-runtime';
import { requestHash } from '../src/contracts.js';
import { execute, planningJob, verifyExecution } from '../src/execution.js';
import { PlanningError } from '../src/planning-schema.js';
import { readyDraft } from './planning-fixture.js';

const fake = new URL('../../../code-agent/packages/worker-runtime/tests/fixtures/host.mjs', import.meta.url).href;
const code = (expected: string) => (error: unknown) =>
  (error instanceof RuntimeError || error instanceof ArtifactError || error instanceof ContractError || error instanceof PlanningError) && error.code === expected;
function fixture(t: TestContext, output: unknown, kind: HostConfig['kind'] = 'codex', bytes = Buffer.from('검증된 문서\r\n한글\n')) {
  const root = fs.mkdtempSync(join(tmpdir(), 'worker-execution-test-'));
  t.after(() => {
    const delta = relative(tmpdir(), root);
    assert.ok(delta && !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const request = JSON.parse(fs.readFileSync(new URL('../../examples/v2/request.json', import.meta.url), 'utf8'));
  request.artifacts.forEach((artifact: any, index: number) => {
    artifact.path = 'input-' + index + '.md';
    artifact.revision = 'test:1';
    artifact.sha256 = createHash('sha256').update(bytes).digest('hex');
    fs.writeFileSync(join(root, artifact.path), bytes);
  });
  const policy: ArtifactPolicy = {
    schema: 'agent-worker.artifact-policy', schemaVersion: 1, requestHash: requestHash(request),
    limits: { maxFileBytes: 65536, maxTotalBytes: 262144 },
    projects: [{ projectId: request.projectId, root, inputs: request.artifacts.map((artifact: any) =>
      ({ path: artifact.path, type: 'file', revision: artifact.revision })), outputs: [] }],
  };
  const executable = join(root, 'host.mjs'), audit = join(root, 'audit.json');
  fs.writeFileSync(executable, 'import { run } from ' + JSON.stringify(fake) + ';\nrun(' +
    JSON.stringify({ kind, output, audit, expectedText: bytes.toString('utf8'), forbidden: root }) + ');\n');
  const config: HostConfig = { schema: 'agent-worker.host', schemaVersion: 1, kind, executable, model: 'test-model',
    timeoutMs: 5000, maxPromptBytes: 65536, maxOutputBytes: 65536 };
  return { request, policy, config, root, audit };
}

const ready = readyDraft();
test('줄 번호는 원문을 보존하며 한도를 넘으면 기존 형식의 해시로 재검증한다', async t => {
  const f = fixture(t, ready);
  const { documents } = captureContext(requestHash(f.request), f.request.artifacts, f.policy, 1024 * 1024);
  const job = planningJob(f.request, documents);
  const first = job.input.documents[0]!;
  assert.equal(first.text, documents[0]!.text);
  assert.ok('lines' in first);
  assert.deepEqual(first.lines, [{ line: 1, text: '검증된 문서' }, { line: 2, text: '한글' }, { line: 3, text: '' }]);
  const raw = planningJob(f.request, documents, false);
  const maxPromptBytes = Buffer.byteLength(JSON.stringify(raw.input)) + Buffer.byteLength(raw.instructions) + Buffer.byteLength(JSON.stringify(raw.outputSchema));
  const result = await execute(f.request, f.policy, { ...f.config, maxPromptBytes });
  assert.equal(result.execution!.promptHash, contentHash(raw));
  verifyExecution(f.request, result, f.policy);
  result.execution!.promptHash = contentHash({ changed: true });
  assert.throws(() => verifyExecution(f.request, result, f.policy), code('planning-execution-mismatch'));
});

for (const kind of ['codex', 'claude'] as const) {
  test(kind + ': verified bytes produce an inline draft without publication', async t => {
    const f = fixture(t, ready, kind);
    const before = structuredClone(f.request);
    const result = await execute(f.request, f.policy, f.config);
    assert.deepEqual(result.draft, ready);
    assert.equal(result.publication, 'pending');
    assert.deepEqual(result.binding, f.request.binding);
    assert.equal(result.inputHash, requestHash(f.request));
    assert.equal(result.verification.inputs.length, f.request.artifacts.length);
    assert.deepEqual(f.request, before);
    assert.equal(fs.readdirSync(f.root).some(name => name.includes('plan.md')), false);
  });
}
test('context and decision requests preserve questions', async t => {
  for (const status of ['needs-context', 'needs-decision']) {
    const draft = { ...ready, status, questions: [{ id: 'Q-1', question: '정책은?', reason: '누락' }] };
    const f = fixture(t, draft);
    assert.deepEqual((await execute(f.request, f.policy, f.config)).draft, draft);
  }
});
test('malformed, incomplete and forged drafts are rejected', async t => {
  for (const draft of [
    { ...ready, requirements: 'invalid' }, { ...ready, plan: { files: [] } },
    { ...ready, phase: 'unknown' },
    { ...ready, binding: {} }, { ...ready, status: 'needs-context', questions: [] },
  ]) {
    const f = fixture(t, draft);
    await assert.rejects(execute(f.request, f.policy, f.config), code('planning-draft-invalid'));
  }
});

test('bad policy and changed artifact bytes fail before any host execution', async t => {
  const f = fixture(t, ready);
  await assert.rejects(execute(f.request, { ...f.policy, requestHash: 'f'.repeat(64) }, f.config), code('artifact-policy-mismatch'));
  fs.writeFileSync(join(f.root, f.request.artifacts[0].path), 'changed');
  await assert.rejects(execute(f.request, f.policy, f.config), code('artifact-hash-mismatch'));
  assert.equal(fs.existsSync(f.audit), false);
});
test('binary and invalid UTF-8 documents cannot enter a model prompt', async t => {
  for (const bytes of [Buffer.from([0xff]), Buffer.from([65, 0, 66])]) {
    const f = fixture(t, ready, 'codex', bytes);
    await assert.rejects(execute(f.request, f.policy, f.config), code('input-encoding-invalid'));
    assert.equal(fs.existsSync(f.audit), false);
  }
});
test('v1 requests cannot open a host', async t => {
  const f = fixture(t, ready);
  const v1 = JSON.parse(fs.readFileSync(new URL('../../examples/request.json', import.meta.url), 'utf8'));
  await assert.rejects(execute(v1, f.policy, f.config), code('unsupported-handoff-version'));
  assert.equal(fs.existsSync(f.audit), false);
});
test('CLI executes with one JSON result and retains caller files', t => {
  const f = fixture(t, ready, 'claude');
  const paths = ['request.json', 'policy.json', 'host.json'].map(name => join(f.root, name));
  [f.request, f.policy, f.config].forEach((value, index) => fs.writeFileSync(paths[index], JSON.stringify(value)));
  const before = paths.map(path => fs.readFileSync(path, 'utf8'));
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const run = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  const probe = run(['preflight', paths[2]]);
  assert.equal(probe.status, 0, probe.stdout + probe.stderr);
  assert.equal(JSON.parse(probe.stdout).modelCalled, false);
  assert.equal(fs.existsSync(f.audit), false);
  const result = run(['execute', ...paths]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stderr, '');
  const data = JSON.parse(result.stdout);
  assert.equal(data.status, 'executed');
  assert.equal(data.validation, 'planning-traceability');
  assert.equal(data.schemaVersion, 2);
  assert.equal(data.modelCalled, true);
  assert.deepEqual(paths.map(path => fs.readFileSync(path, 'utf8')), before);
  fs.writeFileSync(join(f.root, f.request.artifacts[0].path), 'private-content');
  const failed = run(['execute', ...paths]);
  assert.equal(failed.status, 1);
  assert.equal(JSON.parse(failed.stdout).code, 'artifact-hash-mismatch');
  assert.equal(failed.stdout.includes('private-content'), false);
  assert.equal(failed.stdout.includes(f.root), false);
});

test('requirements and design execute with phase-specific documents', async t => {
  for (const phase of ['requirements', 'design'] as const) {
    const draft = readyDraft(phase);
    const f = fixture(t, draft);
    f.request.phase = phase;
    f.request.binding.subject.phase = phase;
    f.policy.requestHash = requestHash(f.request);
    assert.deepEqual((await execute(f.request, f.policy, f.config)).draft, draft);
  }
});

test('whitespace-only requirement text cannot become ready drafts', async t => {
  const f = fixture(t, { ...ready, requirements: ready.requirements.map(item => ({ ...item, description: '  ' })) });
  await assert.rejects(execute(f.request, f.policy, f.config), code('planning-draft-invalid'));
});

test('공백뿐인 선행 문서는 모델 호출 없이 자료를 요청하고 같은 봉투를 재검증한다', async t => {
  const f = fixture(t, ready, 'codex', Buffer.from(' \r\n\t'));
  const result = await execute(f.request, f.policy, f.config);
  assert.equal(result.modelCalled, false);
  assert.equal(result.draft.questions.length, 2);
  assert.equal(fs.existsSync(f.audit), false);
  assert.deepEqual(verifyExecution(f.request, result, f.policy), result);
});

test('missing phase inputs returns questions without invoking the host', async t => {
  const f = fixture(t, ready);
  f.request.artifacts = [];
  f.policy.requestHash = requestHash(f.request);
  const result = await execute(f.request, f.policy, f.config);
  assert.equal(result.modelCalled, false);
  assert.equal(result.origin, 'input-check');
  assert.equal(result.draft.status, 'needs-context');
  assert.equal(result.draft.questions.length, 2);
  assert.equal(fs.existsSync(f.audit), false);
});
