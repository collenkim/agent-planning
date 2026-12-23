import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';

test('설치 전부터 빌드·연결·버전·수신 명령 오류까지 순서대로 안내한다', t => {
  const base = mkdtempSync(join(tmpdir(), 'worker-doctor-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'worker');
  const file = (path, text) => {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  const script = join(dir, 'scripts/doctor.mjs');
  const deps = { zod: '4.6.7' };
  for (const name of ['worker-contracts', 'worker-runtime']) deps['@code-agent/' + name] = 'file:../common/' + name;
  file('package.json', JSON.stringify({ name: 'agent-planning', bin: { 'agent-planning': 'cli.cjs' }, dependencies: deps }));
  mkdirSync(dirname(script));
  cpSync(join(import.meta.dirname, 'doctor.mjs'), script);
  const expect = (pattern, status = 1) => {
    const result = spawnSync(process.execPath, [script], { cwd: base, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, status, result.stderr);
    assert.match(result.stdout, pattern);
    assert.match(result.stdout, /NOT_RUN/);
  };
  expect(/worker-contracts 소스/);
  for (const name of ['worker-contracts', 'worker-runtime']) {
    const pkg = JSON.stringify({ name: '@code-agent/' + name, version: '1.0.0' });
    const path = '../common/' + name;
    file(path + '/package.json', pkg);
    expect(/빌드가 없습니다/);
    file(path + '/dist/src/index.js', '');
    file(path + '/dist/src/artifacts.js', '');
    expect(/연결 또는 버전/);
    file('node_modules/@code-agent/' + name + '/package.json', pkg);
  }
  file('node_modules/zod/package.json', '{"version":"3.0.0"}');
  expect(/zod 필요/);
  file('node_modules/zod/package.json', '{"version":"4.6.7"}');
  expect(/워커 빌드/);
  file('cli.cjs', 'console.log("invalid")');
  expect(/조회 실패/);
  const info = { schema: 'agent-planning.capabilities', schemaVersion: 1, requestVersions: [2], resultVersions: [2],
    acceptanceVersions: [2], execution: { requestVersions: [2] }, integrations: { codeAgent: true }, commands: ['execute', 'prepare-dispatch'] };
  const build = () => file('cli.cjs', 'console.log(JSON.stringify(' + JSON.stringify(info) + '))');
  build();
  expect(/필수 명령/);
  info.commands.push('prepare-publication-acceptance');
  build();
  expect(/^PASS/, 0);
});
