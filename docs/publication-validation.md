# 상세 문서·발행·게이트 검사

2026-12-01, Windows 로컬 환경에서 검사했다. 이번 범위는 상세 문서 필드·역할별 문서 세트·기존 code-agent 문서 게이트 직접 연결과 실행·발행·수신 회귀다. 실제 모델·사용자 작업 상태·외부 서비스는 사용하지 않았다.

## 기준 원본

작업 시작 기준은 agent-planning `58d2951`, code-agent `9001f24`, agent-review `4fb1acc`다. 다음 원본을 고정했다. code-agent에는 읽기 전용 변환 함수를 추가했으며 기존 게이트 함수·상태 형식은 수정하지 않았다.

| 기준 파일 | 시작 SHA-256 |
|---|---|
| src/render.ts | `CADEF937711FAEECADA08F9283F8A4974FC57D552AF21ADD67364578D76B2D33` |
| src/planning-schema.ts | `CA19AD18B643A183C9B3E4832C5D8970C1DEDD44472C4F11F84366BAB68A3AA8` |
| src/planning-policy.ts | `92D61A3876ACD6107E8E74EAFFDFDDE76AD667B3B90A3F5A87EF6D59450A33C7` |
| src/execution.ts | `8D24CCA7B40AD5260A52C0967D14735B719B9F2F65A69ED36BE8B8A85B558C06` |

## 이번 실행 결과

- `npm.cmd run build`: PASS.
- 아래 영향 검사: **76건 PASS, 실패·생략 0건**.

```text
node --test --test-concurrency=4 dist/tests/work-documents.test.js dist/tests/execution.test.js dist/tests/planning-policy.test.js dist/tests/publication-acceptance.test.js dist/tests/publication.test.js dist/tests/cli.test.js dist/tests/contracts.test.js dist/tests/delivery.test.js dist/tests/artifacts.test.js
```

확인한 범위:

- 상세 요구·설계·기능·업무 규칙·예외·재현 필드의 참조와 정확한 근거를 검사하고 선행 상세 내용을 보존한다.
- 새 호스트 JSON Schema는 모든 객체에서 추가 속성을 거부하고 모든 필드를 명시하도록 대조한다. documentation이 없으면 null이며 기존 v2의 필드 생략은 읽기 계약으로 유지한다.
- 수신 제안은 역할별 출력만 포함하며 대기 결과에 완료 문서를 내보내지 않는다.
- 발행 결과 → 수신 검증 → code-agent 문서 변환 → 실제 stagedDocumentProblems 경로를 작은 임시 저장소에서 검사한다. 사용자 프로젝트와 code-agent CLI·설치·상태·승인·원장은 사용하지 않는다.
- feature/refactor/fix 제출 문서가 기존 게이트를 통과하며, scope 이탈·preserve 누락·재현 누락·오류 로그 없는 로그 재현은 차단된다. 변환 함수는 파일·상태를 쓰지 않으며 02 영향 분석을 보존한다.
- 상세 필드 없는 이전 v2 형식의 독립 발행은 유지하며 기존 설계 게이트를 우회하지 않는다.
- 요구·설계·계획 발행 전체와 실행 봉투를 다시 검사하고 호출자 상태·파일을 보존한다.
- 산출물·원문·실행·결과·발행 메타데이터의 변조, 파일 추가·누락, junction·하드 링크를 거부한다.
- 취소·교체·낡은 배정은 파일을 읽기 전에 거부하며 발행 뒤 입력·프롬프트 변경도 차단한다.
- 중복 결과와 정책 변경에 따른 충돌을 구분하고 검사 중 또는 저장 직전 상태 경합을 거부한다. 미결 질문이 있는 결과는 수신해도 대기 상태를 유지한다.
- 새 배정·발행 검사·수신 CLI는 JSON 하나를 출력하며 인자 파일을 수정하지 않는다.
- 발행 결과를 별도 critic 배정·읽기 정책으로 실제 agent-review의 validateRequest·verifyAssessment에 전달한다. 예전 입력 정책과 변조한 파일은 거부한다. 모델 판정은 합성이며 자동 배정은 구현하지 않았다.
- 기존 발행 재시도·잠금·rename 실패 복구·경로·크기 제한과 feature/refactor PlanSchema, 계약·파일 수신·CLI 회귀를 함께 검사한다.
- 저장소 예제는 모델 없이 실제 발행·재검증·수신 제안·CAS·중복 차단을 재현한다.

code-agent의 별도 변환 단위 검사와 빌드 결과는 [해당 검증 기록](../../code-agent/doc/reviews/2026-12-01-planning-documents-validation.md)에 있다. 현재 실행 결과만 집계했으며 기존 단언과 게이트를 약화하지 않았다.

## NOT_RUN

- 실제 Codex/Claude 모델의 계획·리뷰 품질: 원인: 합성 봉투·판정만 사용했다. 후속: 사람이 지정한 호스트·모델로 별도 평가한다.
- code-agent 자동 계획/critic 배정·업무 문서 반영·수신 영속 저장·승인 흐름: 원인: 이번 변경은 읽기 전용 변환·게이트 직접 검사까지다. 후속: 실제 작업의 고정 입력 구성과 자동 배정, 잠금 수신·질문·지적 반영을 연결한다.
- 운영 프로세스 강제 종료·재시작, 자동 잠금 회수, 전원 장애 내구성, 악의적인 동시 파일 교체에 대한 OS 격리: 실패 주입과 경합 fixture가 이 범위를 증명하지 않는다.
- 다른 프로젝트 전체 회귀·브라우저·성능·부하 검사는 실행하지 않았다.
