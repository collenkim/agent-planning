# 입출력 계약

binding·원본 매핑·수신 규약은 [공통 인계 계약](../../code-agent/doc/worker-handoff.md)을 따른다. 구현은 @code-agent/worker-contracts를 공유한다.

[파일 검증 계약](../../code-agent/doc/artifact-verification.md)은 호출자가 제공하는 접근 정책과 실제 바이트 검사 규칙을 정의한다.

## 버전과 명령

요청·결과 v1과 v2를 검증한다. v1 예제와 해시는 유지한다. v2는 배정 연결이 필수이며 수신 검사는 v2만 지원한다. v1을 자동 승격하지 않는다.

capabilities의 integrations.codeAgent는 true다. codeAgent 필드는 analysis·design·plan의 선택 연결(optIn), 기존 문서 게이트 사용(nativeGates)을 표시한다. externalCritic은 true이며 호출자인 code-agent가 별도 critic을 agent-review에 배정할 수 있다는 뜻이다. 이 워커가 리뷰를 직접 실행하지는 않는다. automaticApproval은 false이며 master-agent 직접 연결도 제공하지 않는다. 실제 모델 품질 검증 여부와는 별개다.

| 명령 | 동작 |
|---|---|
| capabilities | 역할·명령·계약 버전·모델 및 연동 구현 여부 |
| validate-request <request.json> | 요청 형식·중복 ID·역할 연결 |
| validate-result <request.json> <result.json> | 결과 형식·요청 연결·상태 일관성 |
| prepare-acceptance <request.json> <result.json> <delivery-state.json> | 현재 배정과 대조한 수신 영수증 저장 제안 |
| verify-request <request.json> <policy.json> | v2 입력의 실제 파일·접근 범위·개정·SHA-256 검사 |
| verify-result <request.json> <result.json> <policy.json> | 요청·결과 연결과 입력·산출물 파일 검사 |
| prepare-verified-acceptance <request.json> <result.json> <delivery-state.json> <policy.json> | 현재 배정과 파일을 함께 검사한 수신 제안 |
| preflight <host.json> | 호스트 버전만 확인, 모델 호출 없음 |
| execute <request.json> <policy.json> <host.json> | v2 파일 검증·호스트 호출·출력 계약 검증, 파일·작업 상태 저장 없음 |
| verify-draft <request.json> <draft.json> <policy.json> | 요구·설계·계획의 원문·근거·연결 검사 |
| verify-execution <request.json> <execution.json> <policy.json> | 실행 봉투 v2·입력·프롬프트·출력 재대조 |
| publish <request.json> <execution.json> <delivery-state.json> <input-policy.json> <publication-policy.json> | 현재 배정을 대조하여 새 산출물 묶음 발행·결과 v2 반환 |
| prepare-dispatch <request.json> <input-policy.json> | 입력 파일을 검사하고 최초 배정용 pending 상태 반환. 저장은 호출자가 수행 |
| verify-publication <request.json> <execution.json> <input-policy.json> <publication-policy.json> | 실행 봉투에서 재생성한 예상 묶음과 발행 파일 전체를 읽기 전용으로 대조 |
| prepare-publication-acceptance <request.json> <execution.json> <delivery-state.json> <input-policy.json> <publication-policy.json> | 현재 배정·실행 봉투·발행 전체를 함께 검사한 수신 제안 |
| help | 명령 목록 |

stdout은 JSON 하나다. 종료 코드는 성공 0, JSON·계약·호스트 실행 오류 1, 사용법 오류 2, 파일 접근 오류 3이다. validate는 status: valid, validation: contract-only를 반환한다. prepare-acceptance는 status: eligible, validation: delivery-contract-only와 expectedRevision·expectedStateHash·nextState를 반환한다. 입력 파일은 수정하지 않는다.

### 연동 계획 오류

`.worker-context/context.json`이 있는 ready 계획의 작업 배정 검사에서 실패하면 기존 `code`와 함께 `taskIssue`를 제공한다. 예를 들어 T1 소유 파일을 T2에 다시 배정한 경우 다음과 같이 응답한다.

```json
{
  "status": "error",
  "code": "planning-reference-invalid",
  "taskIssue": { "kind": "duplicate-owner", "taskId": "T2" },
  "message": "요구·기준·설계·작업·파일·테스트의 연결을 확인하세요."
}
```

`duplicate-owner`는 두 번째 소유 작업, `dependency-order`는 선행 작업보다 앞에 놓인 작업, `stage-order`는 단계 순서를 어긴 작업을 가리킨다. 세 경우 모두 `planning-reference-invalid`다. 해당 작업의 요구에 파일 또는 수락 기준이 빠지면 `planning-coverage-missing`에 `task-coverage`를 붙인다. 경로와 원문은 포함하지 않는다. 다른 오류나 이전 버전의 응답에는 `taskIssue`가 없을 수 있다.

## 참조

같은 두 응답의 `reviewQuestions[]`는 검토자가 확인할 후보 목록이다. 예를 들어 “거부 시 잔액 유지”에 대한 수락 기준은 있고 연결한 실패 테스트가 없으면 다음 항목이 생긴다.

```json
{"requirement":"R1","quoteIndex":0,"clause":"거부 시 잔액 유지","category":"failure","criterionIds":["AC-R1-2"],"missing":"test","question":"잔액 유지 조건을 어떤 연결된 테스트에서 확인하나요?"}
```

`quoteIndex`는 해당 요구의 sourceQuotes에서 0부터 센다. `clause`는 240자까지 표시한다. 수락 기준이 없으면 `missing`은 `acceptance`이고 기준 ID 목록은 비어 있다. 최대 64건이며 추가 후보가 있으면 `reviewQuestionsTruncated`가 true다. 기존 초안·질문·영수증과 승인 판정은 바꾸지 않는다.

`verify-draft`와 `prepare-publication-acceptance` 응답의 `trace[]`는 요구 ID와 원문 인용, 각 수락 기준의 기대 결과, 연결된 작업과 테스트 ID·유형을 담는다. 계획 전에는 작업 배열이 비어 있다. 이 값은 검토용으로 초안에서 계산하며 영수증 해시에는 추가하지 않는다.

두 명령은 `traceVersion: 1`과 `draftHash`를 반환한다. 지원 버전은 `capabilities`의 `planning.traceVersions`에서 확인한다. v2 계획 요청과 보관한 응답을 `readPlanTrace(request, response)`에 전달하면 요청 해시와 초안 해시를 대조하고 초안에서 다시 계산한 연결이 저장된 값과 같은지 확인한다. 결과가 포함된 경우 요청·결과의 배정과 상태도 대조한다.

예를 들어 `ready`인 계획은 `trace[0].acceptance[0].tasks[0].tests[0].id`로 첫 테스트 ID를 조회할 수 있다. 자료나 결정이 필요한 계획은 `status`와 `questions`에 상태와 질문 ID를 반환하고 `trace`는 비워 둔다. 결과가 없는 초안의 `resultId`는 null이다. 이전 응답에 버전이 없으면 원본 입력으로 검증 응답을 다시 구한다. 보관본 대조만으로 제출자의 신원, 현재 파일, 승인이나 테스트 성공을 판정할 수 없다.

Artifact는 id·projectId·kind·path·revision·sha256을 갖는다. kind는 request, policy, contract, code, requirements, design, plan, test-spec, verification, diff 중 하나다. path는 저장소 기준 슬래시 상대 경로다. 절대 경로·상위 이동·역슬래시·콜론·빈 경로 조각을 거부한다. revision은 호출자의 커밋 또는 스냅샷 식별자이고 sha256은 소문자 64자리다.

validate 명령은 형식만 검사한다. verify 명령은 별도 정책으로 허용한 프로젝트·경로·개정과 실제 파일 바이트를 대조하며 심볼릭 링크·junction·하드 링크를 거부한다. Artifact는 agent-knowledge ItemRef와 다른 계약이다. 입력은 명시적으로 허용한 다른 프로젝트의 근거도 담을 수 있다. examples/v2는 형식 예제, examples/artifacts는 실제 파일 검증 예제다.

## 요청

공통 필드는 schema: agent-planning.request, schemaVersion: 1 또는 2, requestId, projectId다.

- phase: requirements / design / plan.
- sourceRequest: 공백까지 보존하는 사용자 원문.
- scope.include / exclude / preserve: 포함·제외·보존 조건.
- artifacts: 입력 참조 목록.

scope는 업무 범위 데이터이며 파일 접근을 강제하지 않는다.

v2에는 binding이 필수다. subject.kind는 planning이며 subject.phase와 요청 phase가 같아야 한다. v2 requestId·projectId·binding 식별자는 앞뒤 공백을 보정하지 않는다. 기타 일반 문자열은 기존 규칙대로 정리한다. 알 수 없는 필드와 지원하지 않는 버전은 거부한다.

## 결과

공통 필드는 schema: agent-planning.result, schemaVersion, requestId, inputHash다. 요청과 결과의 버전은 같아야 한다. v2는 projectId·binding을 그대로 반환하고 재전송에도 유지되는 resultId를 추가한다.

- phase는 요청과 일치해야 한다.
- status: ready / needs-context / needs-decision.
- artifacts: 배정된 프로젝트의 산출물 참조.
- questions: id·question·reason.

ready에는 미해결 질문이 없어야 한다. requirements에는 requirements, design에는 design, plan에는 plan과 test-spec 산출물이 필요하다. 대기 상태에는 질문이 필요하다.

결과 상태는 워커의 제출·판정이다. 수신 상태 accepted도 결과를 받았다는 뜻이며 승인·테스트 성공·전체 완료를 대신하지 않는다.

## 해시와 수신 검사

requestHash(request)를 사용한다. v1은 파싱 후 필드 정의 순서의 JSON을, v2는 검증된 전체 요청의 객체 키를 재귀적으로 정렬한 JSON을 UTF-8 SHA-256으로 해시한다. 배열 순서는 유지한다. 원시 파일 바이트의 해시와 다르다. 기존 축약 해시는 binding 안에 그대로 보존한다.

validateResult는 주어진 요청·결과끼리만 대조한다. 오래된 쌍도 통과할 수 있으므로 수신에는 prepareAcceptance(request, result, currentState)를 사용한다. createDeliveryState는 배정 때 한 번 호출해 저장한다. 수신 때마다 pending 상태를 재생성하면 안 된다.

호출자는 최신 배정 슬롯에서 상태를 읽고, 잠금/트랜잭션 안에서 assertCurrentDelivery로 재확인한 뒤 영수증과 업무 결과를 원자적으로 저장한다. 취소·재배정 시 revision도 증가시킨다. 함수와 CLI는 저장·잠금·단계 이동을 수행하지 않는다.

오류 코드는 공통 계약의 binding-mismatch, input-mismatch, stale-request, inactive-dispatch, duplicate-result, conflicting-result, concurrent-update 등을 따른다. v1 수신·버전 혼용은 unsupported-handoff-version, 구조 오류는 CLI에서 invalid-contract다.

해시는 실행 주체·업무적 정확성을 증명하지 않는다. 실제 파일 검사는 verifyRequestArtifacts·verifyResultArtifacts·prepareVerifiedAcceptance로 수행한다. 정책 발급·고정 스냅샷·실행 출처 확인·런타임 저장 연결은 호출자의 책임이다. 독립 실행 어댑터는 새 세션과 실행 기록을 관찰하지만 기존 런타임 수신·저장을 대신하지 않는다.

## 파일 검사와 수신

정책은 schema: agent-worker.artifact-policy, schemaVersion: 1이며 현재 requestHash, 프로젝트별 실제 절대 root, 입력·산출물의 별도 허용 경로와 revision, 파일당·전체 크기 한도를 갖는다. 모델이 반환한 정책을 신뢰하지 않는다. 필드와 오류 코드는 [파일 검증 계약](../../code-agent/doc/artifact-verification.md)을 따른다.

verifyRequestArtifacts(request, policy)는 요청 입력을, verifyResultArtifacts(request, result, policy)는 결과 연결과 참조 파일을 검사한다. planning은 결과 산출물도 확인하며 review는 요청의 입력 목록 전체를 확인한다. v1 파일 검사 요청은 unsupported-handoff-version으로 거부한다.

prepareVerifiedAcceptance(request, result, currentState, policy)는 파일 접근 전 현재 배정·중복·취소를 대조하고 파일까지 검사한 제안을 반환한다. 저장 전 CAS·원자적 저장은 호출자가 수행한다. 기존 prepareAcceptance와 prepare-acceptance는 계약 전용이다.

verify CLI는 status: verified, validation: artifact-content, 파일 검사와 수신을 함께 수행하는 CLI는 status: eligible, validation: delivery-and-artifact-content다. verification에는 요청·정책 해시, 참조·확인 바이트 수가 들어가며 본문·절대 루트는 반환하지 않는다. 참조 검증 실패는 종료 코드 1, JSON 인자 파일의 접근 실패는 3이다.

OS 읽기 성공은 업무 권한 부여가 아니다. 호출자의 허용 목록과 OS 접근이 모두 충족되어야 한다. revision 허용 대조는 Git 커밋의 내용 증명이 아니다. 호출자는 검사부터 소비·수신까지 변경되지 않는 스냅샷을 제공한다. 전후 변경 감지는 OS 샌드박스나 원자적 디렉터리 탐색을 대신하지 않는다.

## 호스트 실행

검증한 원문 `text`를 그대로 전달한다. 8,192자 이하의 문서에는 줄 번호와 해당 줄 전체를 담은 보조 표 `lines`도 제공한다. 인용은 줄 번호를 제외한 원문과 일치해야 한다. 표를 추가하면 호스트의 입력 상한을 넘는 경우 기존 원문 형식으로 실행한다. 상한 자체는 유지한다.

기존 실행 기록도 재검증할 수 있도록 두 형식으로 입력을 다시 구성해 프롬프트 해시를 비교한다. 그 외 해시, 현재 배정·입력·출력과 일치하지 않는 실행은 거부한다.

설정·제한·실행 증거·오류는 [공통 실행 계약](../../code-agent/doc/worker-execution.md)을 따른다. execute는 요청 v2만 받고 validation: planning-traceability를 반환한다. 모델을 호출하면 status: executed, 필수 선행 입력이 없으면 status: needs-context다. preflight는 버전 검사이며 인증·모델 성공을 보장하지 않는다.

실행 봉투 v2의 필드와 구조화 초안·발행 정책은 [산출물과 발행](publication.md)이 정본이다. execute는 파일을 쓰지 않고 publish가 별도 정책으로 문서와 정식 결과 v2를 발행한다. 이전 실행 봉투 v1은 새 발행에 쓰지 않는다. 요청·결과 v1/v2의 기존 검사와 해시는 유지한다.

발행 수신에는 preparePublicationAcceptance를 사용한다. prepareVerifiedAcceptance의 참조 파일 검사에 더해 실행·원문·발행 메타데이터 전체와 현재 배정을 대조한다. CLI는 status: eligible, validation: planning-publication-delivery와 expectedRevision·expectedStateHash·nextState·publication·result·draft·envelopeHash·verification을 반환한다. 영수증은 기존 prepareAcceptance와 동일하게 파생 결과 전체의 contentHash를 사용한다. 현재 상태와 파일을 수정하지 않으며 코드 게이트·사용자 승인·원자적 저장은 호출자 책임이다.

수신 제안의 workDocuments는 현재 역할의 문서만 담는 추가 필드다. 상세 documentation과 변환 규약은 [산출물과 발행](publication.md)을 따른다. v1/v2 요청·결과와 수신 영수증 형식은 유지한다. documentation은 초안 v2의 선택 필드이며, 실행 봉투는 배정 시 사용한 역할·스키마를 포함한 프롬프트 해시를 계속 대조한다.
