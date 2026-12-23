# 요구·설계·계획 산출물과 발행

ready 초안에서는 원문에 나타나는 제한·거부·값 보존·수치 경계·호환·정상 동작 표현을 이용해 [검토 질문](contracts.md#참조)을 만든다. 요구·설계에서는 수락 기준을 확인하고 계획에서는 같은 기준과 작업에 연결된 테스트 유형과 기대 결과도 확인한다. 보완한 초안을 다시 검사하면 질문을 새로 계산한다. 이 검사는 어휘와 연결 관계를 이용하므로 동의어를 놓치거나 불필요한 질문을 만들 수 있다. 빈 목록만으로 의미상 충족을 확정하지 않는다.

설계는 요구 문서, 계획은 요구·설계 문서가 필요하다. 해당 종류의 자료가 없거나 모두 공백이면 호스트를 부르기 전에 `needs-context` 질문을 만든다. 선행 `.worker-context/*.draft.json`은 JSON·스키마·단계·ready 여부가 맞아야 한다. 손상된 구조화 입력은 `planning-reference-invalid`로 거절한다.

계약으로 `.worker-context/context.json`을 받은 ready 계획은 한 파일에 한 작업만 배정한다. 작업은 단계 순서를 지키고 의존 대상 뒤에 둔다. 각 작업의 요구마다 그 작업에 속한 파일과 수락 기준을 모두 연결한다. 검토 시 `trace`에서 원문·기대 결과·작업·테스트 유형을 함께 대조한다.

execute는 구조화 초안을 반환한다. publish는 호출자가 허용한 새 폴더에 문서 묶음을 발행하고 agent-planning.result v2로 변환한다. code-agent의 선택 어댑터가 검증한 현재 배정의 문서·질문·수신 상태를 반영한다. 승인·단계 이동은 기존 게이트를 따른다.

기존 문서 게이트용 세부 정보는 선택 필드 documentation으로 표현한다. 검증한 수신 제안은 해당 단계의 workDocuments도 반환하며, code-agent의 읽기 전용 변환 함수가 이를 기존 완료 hook 게이트로 검사한다. 선택 배정·문서 저장·중단 복구는 [외부 계획 워커](../../code-agent/doc/planning-worker.md)에 연결되어 있다. 승인과 외부 critic은 이 워커가 처리하지 않는다.

## 초안과 검사

agent-planning.draft v2는 phase, status, questions, assumptions, requirements, decisions, plan, testCases를 갖는다. 기존 요청·결과 v1/v2 계약은 유지한다. 이전 실행 봉투 v1의 자유 문서 초안은 새 발행 입력으로 받지 않는다.

- 요구는 R ID·제목·설명·사용자 원문 인용·AC의 given/when/then을 갖는다. ready는 사용자 원문의 비공백 글자를 인용으로 모두 덮어야 한다. 문자 대조는 의미상 누락이나 올바른 요구 해석의 증명이 아니다.
- 설계는 요구 ID·결정·대안·위험·검증 방향과 실제 입력의 artifactId·줄 범위·정확한 인용을 갖는다. 줄 구분은 CRLF/CR을 LF로 정규화한다.
- 계획은 파일·작업·선행 관계·단계 순서·보존 조건·규칙·충돌·이유를 갖는다. 모든 파일과 작업, AC→작업→TC 연결을 검사하며 중복·순환·알 수 없는 참조·보존 조건 축소를 거부한다.
- TC는 수준, 정상/실패/경계/회귀 분류, AC·작업 연결, 선행 조건·행동·기대 결과·명령을 갖는다. 명령은 실행하지 않는다. 작성한 TC의 업무적 충분성은 별도 리뷰 대상이다.
- 선행 자료에 발행된 구조화 초안이 있으면 다음 단계에서 그 R/AC·내용과 설계를 바꾸거나 가정을 누락할 수 없다. 기존 Markdown 입력은 파일·인용을 검사하지만 구조화 초안과 같은 필드 비교는 하지 않는다.
- 설계에는 requirements, 계획에는 requirements와 design 입력이 필요하다. 빠지면 모델 호출 없이 needs-context와 질문을 반환한다. needs-context/needs-decision은 수신하거나 발행해도 승인·완료가 아니다.

### 상세 문서 필드

documentation.schemaVersion은 1이다. 문서가 없을 때 null이며 저장된 이전 초안 v2의 생략도 읽을 수 있다. 새 호스트 출력 JSON Schema는 모든 속성을 필수로 선언한다. 세부 설계가 없는 이전 형식은 독립 발행이 가능하지만 기존 설계 문서 게이트에서는 거부될 수 있다.

- requirements: R별 requirement·data·interfaces·existingCode. 준비 완료일 때 모든 R을 정확히 한 번 포함한다.
- design: 요구 단계는 null. 설계·계획 단계에는 components·flow·api·data의 text와 정확한 입력 evidence, R별 functions(input·processing·output), rules·exceptions가 필요하다. rules/items는 BR-숫자 ID·requirements·condition·outcome·evidence이며 exceptions/items도 같은 필드다. 항목이 없으면 items를 비우고 none에 이유·evidence를 넣는다. 항목과 none을 동시에 제공하지 않는다. 비대상 API·데이터도 이유와 입력 근거가 필요하다.
- reproduction: 재현이 필요한 계획에서 mode(local/log)·testCases를 제공한다. local의 reason은 null, log는 사유가 필요하다. TC 참조를 검사하며 실제 오류 로그의 존재와 테스트 우선 순서는 code-agent의 기존 게이트가 추가 검사한다.

선행 구조화 초안의 상세 요구·설계는 다음 단계에서 생략하거나 바꿀 수 없다. 렌더러는 없는 섹션 내용을 임의로 채우지 않는다. 업무 의미와 검증 충분성은 독립 검토 대상이다. 입력 인용은 실제 바이트로 검사하며 로컬 문서에는 입력 경로:줄로 표시한다. 다른 프로젝트의 자료는 식별자·프로젝트·줄로 구분하며 현재 로컬 게이트의 근거 경로로 자동 변환하지 않는다.

## 명령

```text
verify-draft <request.json> <draft.json> <input-policy.json>
verify-execution <request.json> <execution.json> <input-policy.json>
publish <request.json> <execution.json> <delivery-state.json> <input-policy.json> <publication-policy.json>
prepare-dispatch <request.json> <input-policy.json>
verify-publication <request.json> <execution.json> <input-policy.json> <publication-policy.json>
prepare-publication-acceptance <request.json> <execution.json> <delivery-state.json> <input-policy.json> <publication-policy.json>
```

실행 봉투 v2는 requestId·projectId·resultId·inputHash·binding·verification·origin·modelCalled·execution·draft·draftHash·publication: pending을 담는다. 모델 호출이면 resultId는 실행 runId다. 입력 부족이면 origin: input-check, execution: null이다.

verify-execution과 publish는 현재 입력 바이트·정책, 역할 지침·JSON Schema를 포함한 프롬프트 해시, 출력 해시와 초안, 세션·턴·실행 시각을 다시 대조한다. 해시로 실제 실행 주체를 인증하지 않는다. 호출자는 신뢰하는 직접 실행 경로에서 받은 봉투를 사용한다.

## 발행 정책

정책은 모델 출력과 분리한 신뢰 입력이다. 입력 정책과 별개로 쓰기 위치를 명시한다.

```json
{
  "schema": "agent-planning.publication-policy",
  "schemaVersion": 1,
  "requestHash": "<requestHash(request)의 SHA-256>",
  "executionHash": "<실행 봉투 전체 contentHash의 SHA-256>",
  "projectId": "<요청 프로젝트>",
  "root": "<입력 정책에 등록한 해당 프로젝트의 실제 절대 루트>",
  "directory": "artifacts/planning",
  "revision": "snapshot-1",
  "limits": { "maxFileBytes": 1048576, "maxTotalBytes": 4194304 }
}
```

위 해시는 자리표시자다. directory와 상위 폴더는 호출자가 미리 만들어 둔다. 루트 자체·경로 이탈·장치 경로·.git/.code-agent/.agents/.codex/.claude 경로·링크/junction은 거부한다. 발행 루트는 입력 정책의 같은 프로젝트 루트와 일치해야 한다. 파일당 한도는 최대 1 MiB, 전체 한도는 최대 8 MiB다.

발행 경로는 `<directory>/planning-<executionHash>/`로 코드가 정한다. 모델은 발행 파일명을 정하지 않는다.

| 파일 | 내용 |
|---|---|
| draft.json | 검사한 구조화 초안 |
| 01-requirements.md | 요구·원문 인용·범위·보존 조건·가정·질문 |
| 03-design.md / 04-functional.md | 설계 결정·근거와 수락 기준 |
| plan.json / 07-test-spec.md | 파일·작업·순서와 TC·예정 명령. 실행 결과는 NOT_RUN |
| source-request.txt | 원문 바이트를 UTF-8로 보존한 문자열 |
| execution.json / result.json / publication.json | 실행 봉투·v2 결과·묶음 파일 해시와 정책 해시 |

초안에 존재하는 단계 산출물만 렌더한다. plan.json은 domain이 있으면 기존 feature 필드, 없으면 refactor 공통 필드로 렌더한다. 실제 작업 종류·manifest·전체 문서·독립 검증 명령·승인 조건은 기존 code-agent 게이트가 별도로 검사해야 한다. 02 영향 분석이나 기존 지시서 출처 ID를 만들어 내지 않는다.

## 저장·재시도·수신

publish는 전달받은 현재 배정과 대조한 뒤 배정별 실행 해시의 파일 잠금을 독점 생성한다. 같은 부모의 임시 폴더에 모든 파일을 쓰고, 입력과 현재 배정 스냅샷을 다시 확인한 뒤 디렉터리 rename으로 공개한다. 저장 실패 시 자신이 만든 임시 폴더만 정리한다. 기존 묶음·원본·상태 파일은 덮어쓰지 않는다.

같은 봉투·정책의 재발행은 기존 파일 목록·일반 파일 여부·하드 링크 여부·바이트 전체를 대조하고 같은 결과를 반환한다. 하나라도 다르면 publication-conflict다. 기존 잠금은 publication-busy이며 자동으로 빼앗지 않는다.

결과는 publication·result·acceptance: pending·expectedRevision·expectedStateHash다. 파일 발행은 수신 완료가 아니다. prepare-dispatch는 입력 파일을 확인하고 최초 pending 상태를 반환한다. 기존 슬롯의 재시도·교체 때 revision을 0으로 되돌리는 용도로 사용하지 않는다.

발행 뒤 prepare-publication-acceptance는 파일 접근 전에 현재 배정·취소·교체·중복을 확인한다. 원래 입력 정책으로 실행을 다시 검증하고, 신뢰하는 발행 정책과 실행 봉투에서 문서·원문·실행·결과·발행 메타데이터를 다시 계산한다. 실제 파일 목록과 전체 바이트 해시·일반 파일·링크·크기 한도를 검사한다. 디스크의 result.json이나 publication.json이 주장하는 경로·해시를 접근 권한으로 사용하지 않는다. 발행 정책은 해당 묶음의 재검증 읽기도 허용하는 호출자 입력이다. verify-publication은 같은 검사를 하되 배정 상태는 확인하지 않는다.

수신 제안의 nextState.receipt.resultHash는 파생 결과 전체의 contentHash이며 기존 prepareAcceptance와 일치한다. 발행 위치·revision이 달라져 결과가 바뀌면 충돌이다. 수신한 동일 결과의 재발행도 duplicate-result다. needs-context/needs-decision을 수신해도 질문과 대기 상태를 그대로 유지한다.

호출자는 배정 잠금 안에서 최신 상태를 제공하고 기존 문서·승인 게이트를 검사한 뒤, 저장 직전 assertCurrentDelivery로 다시 대조하여 영수증·업무 결과를 원자 저장한다. 검사부터 소비까지 입력·발행 묶음은 호출자가 고정해야 한다. 워커는 delivery 상태·업무 문서·질문 파일을 저장하지 않는다. 기존 prepare-verified-acceptance는 별도의 출력 읽기 정책으로 참조 파일만 검증하는 API로 유지한다.

취소·교체된 배정, 이미 수신한 결과는 발행 전에 거부한다. 기존 prepare-acceptance는 결과 계약 검사이며 실행 봉투의 출처 검증을 대신하지 않는다.

### 기존 작업 문서로 변환

prepare-publication-acceptance의 workDocuments는 schema: agent-planning.work-documents, schemaVersion: 1, phase, status, documents(file·content)다. ready에만 해당 역할 출력이 담긴다: requirements는 01, design은 03·04, plan은 plan.json·07이다. 대기 결과의 documents는 빈 배열이다. 02 영향 분석은 기존 담당의 산출물을 사용한다.

code-agent의 preparePlanningWorkerDocuments(work, role, workDocuments)는 현재 단계·출력 집합을 확인하고 지시서에서 기존 REQ/DONE/CON ID를 연결한 뒤 stagedDocumentProblems를 호출한다. 형식·원문·근거·AC/TC·scope·preserve·재현 게이트를 약화하지 않는다. 실패하면 blocked와 문제를 반환하고 반영할 문서는 비운다. 성공은 그 역할 문서 검사만 통과했다는 뜻이다.

변환 전 문서 세트·변환 후 문서·지시서 해시는 각각 sourceDocumentsHash·preparedDocumentsHash·sourceSpecHash로 구분한다. 출처 ID 추가로 바뀐 문서를 원래 발행 해시와 같은 것으로 저장하지 않는다. 이 함수는 실행 출처나 현재 배정 인증을 대신하지 않는다. 호출자는 직접 실행한 워커의 수신 검증, 현재 배정/CAS·잠금 저장과 기존 승인 절차를 연결해야 한다. 입력·상태·파일은 수정하지 않는다.

## 오류와 한계

planning-draft-invalid, planning-reference-invalid, planning-evidence-mismatch, planning-coverage-missing, planning-execution-mismatch는 초안·연결·근거·실행 불일치다. publication-policy-invalid, publication-limit, publication-busy, publication-conflict, publication-io-failed는 발행 정책·크기·잠금·기존 결과·파일 접근 오류다. 원문·절대 경로·원시 OS 오류는 오류 메시지에 싣지 않는다. CLI는 이 오류에 종료 코드 1을 반환한다.

디렉터리 공개의 원자성은 상태 DB와의 트랜잭션이나 전원 장애 내구성을 뜻하지 않는다. 강제 종료하면 임시 폴더·잠금이 남을 수 있으며 운영자가 실행 종료를 확인하고 정리해야 한다. 자동 잠금 회수, 운영 프로세스 강제 종료·재시작, 악의적인 동시 파일 교체에 대한 OS 격리, 실제 모델 품질은 이 구현으로 증명하지 않는다.

[모델 없는 발행 예제](../examples/publication/README.md)와 [검증 기록](publication-validation.md)을 참고한다.
