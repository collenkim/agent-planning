# 산출물 발행·수신 검사

2026-12-01, Windows 로컬 환경에서 검사했다. 이번 범위는 발행 묶음의 읽기 전용 재검증·수신 제안·agent-review 입력 계약 호환성이다. 실제 모델·사용자 작업 상태·외부 서비스는 사용하지 않았다.

## 기준 원본

작업 시작 기준은 agent-planning `052e03f`, code-agent `9001f24`, agent-review `4fb1acc`다. 다음 원본을 고정해 발행·실행·수신 계약을 대조했다. 공통 파일 검사기와 code-agent·agent-review 런타임 소스는 수정하지 않았다.

| 기준 파일 | 시작 SHA-256 |
|---|---|
| src/publication.ts | `157D04E9B2095CFDD4D0B3CDF194409B4910D4A791B04377D40A1A85100CE7B9` |
| src/execution.ts | `8D24CCA7B40AD5260A52C0967D14735B719B9F2F65A69ED36BE8B8A85B558C06` |
| src/contracts.ts | `2BE3A958777CCEC8E7B7B49857B8B21F4716D741EA32710A82D2B4336F32BFF8` |
| docs/publication.md | `671AEDE78DCC926F128D638846AAC3881C33DDBDD675E5185C255071AD0FB864` |

## 이번 실행 결과

- `npm.cmd run build`: PASS.
- 아래 영향 검사: **45건 PASS, 실패·생략 0건**.

```text
node --test --test-concurrency=4 dist/tests/publication-acceptance.test.js dist/tests/publication.test.js dist/tests/cli.test.js dist/tests/delivery.test.js dist/tests/artifacts.test.js
```

확인한 범위:

- 요구·설계·계획 발행 전체와 실행 봉투를 다시 검사하고 호출자 상태·파일을 보존한다.
- 산출물·원문·실행·결과·발행 메타데이터의 변조, 파일 추가·누락, junction·하드 링크를 거부한다.
- 취소·교체·낡은 배정은 파일을 읽기 전에 거부하며 발행 뒤 입력·프롬프트 변경도 차단한다.
- 중복 결과와 정책 변경에 따른 충돌을 구분하고 검사 중 또는 저장 직전 상태 경합을 거부한다. 미결 질문이 있는 결과는 수신해도 대기 상태를 유지한다.
- 새 배정·발행 검사·수신 CLI는 JSON 하나를 출력하며 인자 파일을 수정하지 않는다.
- 발행 결과를 별도 critic 배정·읽기 정책으로 실제 agent-review의 validateRequest·verifyAssessment에 전달한다. 예전 입력 정책과 변조한 파일은 거부한다. 모델 판정은 합성이며 자동 배정은 구현하지 않았다.
- 기존 발행 재시도·잠금·rename 실패 복구·경로·크기 제한과 feature/refactor PlanSchema, 계약·파일 수신·CLI 회귀를 함께 검사한다.
- 저장소 예제는 모델 없이 실제 발행·재검증·수신 제안·CAS·중복 차단을 재현한다.

초기 경합 시험은 모의 함수가 실제 파일 검사 경로에 연결되지 않아 실패했다. 실제 사용되는 디렉터리 읽기에 상태 변경을 주입하고 호출 여부와 concurrent-update를 함께 단언한 뒤 위 영향 검사를 다시 실행했다. 기존 단언을 약화하거나 이전 59건 PASS를 이번 결과로 재사용하지 않았다.

## NOT_RUN

- 실제 Codex/Claude 모델의 계획·리뷰 품질: 원인: 합성 봉투·판정만 사용했다. 후속: 사람이 지정한 호스트·모델로 별도 평가한다.
- code-agent 자동 계획/critic 배정·업무 문서 반영·수신 영속 저장·승인 게이트: 원인: 독립 산출물과 기존 정본의 출처 ID·영향 분석·설계/기능 항목 변환이 아직 없다. 후속: 변환과 기존 게이트를 먼저 연결한 뒤 잠금 수신·질문·지적 반영을 검사한다. code-agent 설치·CLI·상태·원장·대시보드는 사용하지 않았다.
- 운영 프로세스 강제 종료·재시작, 자동 잠금 회수, 전원 장애 내구성, 악의적인 동시 파일 교체에 대한 OS 격리: 실패 주입과 경합 fixture가 이 범위를 증명하지 않는다.
- 다른 프로젝트 전체 회귀·브라우저·성능·부하 검사는 실행하지 않았다.
