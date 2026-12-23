# agent-planning

요구사항 분석·설계·구현 및 테스트 계획을 담당한다.

역할 지침, v1/v2 계약, 파일 검증과 Codex·Claude 호스트 실행 CLI를 제공한다. 요구·설계·계획의 원문·근거·AC→작업→TC를 검사하고, 호출자가 허용한 새 묶음에 문서를 발행한다. code-agent의 선택 실행은 배정·기존 문서 게이트·수신 저장·질문·중단 복구까지 연결한다. 별도 critic 배정은 agent-review로 연결된다. [실제 모델 예제](examples/execution/README.md)의 범위는 합성 주문 취소 정책의 요구·설계·계획이다. 기본 브랜치는 master다.

## 실행

Node.js `>=24.19.0 <25`를 사용한다.

첫 설치와 업데이트 후에는 저장소 루트에서 `npm.cmd run doctor`로 확인한다. 빌드 전에도 실행할 수 있다. 실패하면 첫 조치부터 수행하고 같은 명령으로 다음 항목을 확인한다.

| 진단 결과 | 조치 |
|---|---|
| 공통 패키지 소스 또는 빌드 누락 | 형제 폴더의 code-agent를 확인하고 아래 순서로 worker-contracts, worker-runtime을 빌드한다. |
| 설치 버전 또는 연결 불일치 | 이 저장소에서 아래의 `ci` 명령으로 잠금 파일의 의존성을 복원한다. |
| 워커 빌드 누락 | `npm.cmd run build` 후 다시 진단한다. |
| 필수 명령 불일치 | `capabilities`에서 v2 수신과 `prepare-publication-acceptance` 지원을 확인하고 호환되는 공통 패키지와 워커를 다시 빌드한다. |

PASS는 로컬 설치와 기능 조회 성공을 의미한다. 진단은 호스트에 연결하거나 모델을 실행하지 않는다.

```powershell
npm.cmd --prefix ../code-agent/packages/worker-contracts ci --ignore-scripts --no-audit --no-fund
npm.cmd --prefix ../code-agent/packages/worker-contracts run build
npm.cmd --prefix ../code-agent/packages/worker-runtime ci --ignore-scripts --no-audit --no-fund
npm.cmd --prefix ../code-agent/packages/worker-runtime run build
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd test
node dist/src/cli.js capabilities
node dist/src/cli.js validate-request examples/request.json
```

code-agent를 형제 폴더에 체크아웃하고 공통 계약 → 실행 패키지 → 워커 순서로 빌드한다. [v2 예제](examples/v2/README.md)는 현재 배정과 결과의 수신 검사를 보여준다. 수신 상태 저장은 호출자의 책임이다.

빌드만 하려면 `npm.cmd run build`를 실행한다. 전역 설치 없이 사용할 수 있다.


실제 파일 검사는 [파일 검증 계약](../code-agent/doc/artifact-verification.md)과 [실행 가능한 예제](examples/artifacts/README.md)를 따른다. `node examples/artifacts/verify.mjs`로 허용 목록·실제 바이트·현재 배정을 함께 검사할 수 있다. 파일과 수신 상태는 저장하지 않는다.

호스트 실행은 [실행 계약](../code-agent/doc/worker-execution.md)과 [수동 예제](examples/execution/README.md)를 따른다. preflight는 버전만 확인하며 execute는 실제 모델을 호출한다. 자동 시험은 모의 호스트를 사용한다.

구조화 초안·실행 봉투 재검증·문서 발행과 수신 제안은 [산출물과 발행](docs/publication.md)을 따른다. `node examples/publication/run.mjs`는 모델 없이 실제 임시 묶음 발행·재시도·전체 파일 재검증·수신 제안·중복 차단을 확인한다. 발행과 수신은 승인·단계 이동이 아니다.

## 구조

- [작업 지침](AGENTS.md): 개발·커밋 규칙.
- [책임과 연동](docs/architecture.md): 기존 프로젝트와의 경계·후속 구현.
- [입출력 계약](docs/contracts.md): 필드·오류·검증 한계.
- `roles/`: 역할별 입력·행동·출력 지침.
- `src/contracts.ts`: 요청·결과 스키마와 연결 검사.
- `src/cli.ts`: 계약·파일 검증과 호스트 실행 CLI.
- `src/execution.ts`: 검증된 입력·역할·구조화 결과와 실행 봉투 대조.
- `src/planning-schema.ts`, `src/planning-policy.ts`: 단계별 형식·원문·근거·연결 검사.
- `src/render.ts`, `src/publication.ts`: 문서 변환·명시적 정책에 따른 묶음 발행.
- 상세 문서와 `workDocuments`: 현재 역할의 출력만 제공한다. code-agent의 [외부 계획 워커](../code-agent/doc/planning-worker.md)가 기존 게이트 검사와 배정·수신·문서 저장을 소유한다.
- `examples/request.json`: 합성 자료 기반 요청.
- `tests/`: 계약·CLI 검사.

계약 검증의 valid는 형식과 연결 조건이 맞다는 뜻이다. 파일 실재·해시 일치·권한·실제 계획 품질을 증명하지 않는다.

## 커밋 메시지 설정

[docs/commit-convention.md](docs/commit-convention.md)를 따른다. 새 clone에서는 node scripts/git/install-commit-hooks.mjs로 로컬 훅과 템플릿을 설치한다. node --test scripts/git/commit-message.test.mjs로 검사한다.
