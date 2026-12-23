// 설치·컴파일 전에도 쓸 수 있도록 Node 내장 모듈만 사용한다.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = join(import.meta.dirname, '..');
function manifest(dir) {
  try { return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); }
  catch { return null; }
}
function check() {
  const pkg = manifest(root);
  if (!pkg) return '프로젝트의 package.json을 읽을 수 없습니다. 체크아웃을 확인하세요.';
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major !== 24 || minor < 19 || process.versions.node.includes('-')) {
    return '현재 Node.js ' + process.versions.node + ' · 지원 범위 ' + pkg.engines.node + '로 전환하세요.';
  }
  for (const name of ['@code-agent/worker-contracts', '@code-agent/worker-runtime']) {
    const path = pkg.dependencies[name].slice(5);
    const dir = join(root, path);
    const dependency = manifest(dir);
    if (dependency?.name !== name) return path + ' 소스가 없습니다. 형제 폴더의 code-agent 체크아웃을 확인하세요.';
    if (!existsSync(join(dir, 'dist/src/index.js')) ||
        (name.endsWith('contracts') && !existsSync(join(dir, 'dist/src/artifacts.js')))) {
      return name + ' 빌드가 없습니다. README의 공통 패키지 설치 후 npm.cmd --prefix ' + path + ' run build 를 실행하세요.';
    }
    const linked = manifest(join(root, 'node_modules', name));
    if (linked?.name !== name || linked.version !== dependency.version) {
      return name + ' 연결 또는 버전이 다릅니다. npm.cmd ci --ignore-scripts 후 다시 확인하세요.';
    }
  }
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (version.startsWith('file:')) continue;
    const actual = manifest(join(root, 'node_modules', name))?.version;
    if (actual !== version) return name + ' 필요 ' + version + ' · 현재 ' + (actual ?? '미설치') + ' · npm.cmd ci --ignore-scripts 로 복원하세요.';
  }
  const cli = join(root, pkg.bin[pkg.name]);
  if (!existsSync(cli)) return '워커 빌드가 없습니다. npm.cmd run build 를 실행하세요.';
  const probe = spawnSync(process.execPath, [cli, 'capabilities'], { cwd: root, timeout: 10000, encoding: 'utf8', windowsHide: true });
  let info;
  try { if (probe.status === 0) info = JSON.parse(probe.stdout); } catch { /* 진단에는 원문을 포함하지 않는다. */ }
  if (!info) return 'capabilities 조회 실패. README 순서에 따라 공통 패키지와 워커를 다시 빌드하세요.';
  const has = (list, item) => Array.isArray(list) && list.includes(item);
  if (info.schema !== pkg.name + '.capabilities' || info.schemaVersion !== 1 ||
      ![info.requestVersions, info.resultVersions, info.acceptanceVersions, info.execution?.requestVersions].every(v => has(v, 2)) ||
      info.integrations?.codeAgent !== true || !['execute', 'prepare-dispatch', 'prepare-publication-acceptance'].every(c => has(info.commands, c))) {
    return '연동 계약 또는 필수 명령 불일치. 공통 패키지와 워커의 버전을 맞추고 다시 빌드하세요.';
  }
  return null;
}

const issue = check();
console.log(issue ? 'FAIL · ' + issue : 'PASS · agent-planning · Node.js ' + process.versions.node + ' · 의존성·빌드·v2 수신 확인');
console.log('모델 호출 및 품질 검증은 NOT_RUN입니다.');
process.exitCode = issue ? 1 : 0;
