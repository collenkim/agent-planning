# 산출물 검증·발행 검사

2026-12-01, Windows 로컬 환경에서 검사했다. 범위는 agent-planning의 구조화 초안·실행 봉투·발행과 기존 계약·파일 검사·CLI다. 실제 모델·사용자 작업 상태·외부 서비스는 사용하지 않았다.

## 기준 원본

작업 시작 기준은 agent-planning `72ff5c2`, code-agent `de5f5af`다. 다음 원본을 고정해 업무 형식과 파일·수신 계약을 대조했다. code-agent 런타임 소스는 수정하지 않았다.

| 기준 파일 | 시작 SHA-256 |
|---|---|
| agent-planning/docs/contracts.md | `FFF83613615EBE0218F05136C983D159D09D6940CA0EFD85FAEF0979F1F347F8` |
| code-agent/src/core/plan.ts | `FAE79533EC26CF4AC87E58C32946746448DF55A44991AD8F3EB29D520ACA6269` |
| code-agent/doc/planning.md | `11EA2FF04AAEEC981CE013134B304961EDFE8E032825170F4BCAD1DF52FD5239` |
| code-agent/packages/worker-contracts/src/artifacts.ts | `5788796E82188EC89DAE00010B03DDE4D17C195AF822AC148B2DF25F00560C4A` |

## 이번 실행 결과

- `npm.cmd run build`: PASS.
- 아래 영향 검사: **59건 PASS, 실패·생략 0건**.

```text
node --test --test-concurrency=4 dist/tests/execution.test.js dist/tests/planning-policy.test.js dist/tests/publication.test.js dist/tests/cli.test.js dist/tests/contracts.test.js dist/tests/delivery.test.js dist/tests/artifacts.test.js
```

확인한 범위:

- Codex·Claude 모의 호스트의 새 실행 봉투, 요구·설계·계획의 단계별 출력과 파일 미발행.
- 자료 부족 시 모델 무호출, 질문 보존, 원문·인용·선행 구조화 요구/설계 대조, R/AC/작업/파일/TC 연결, 중복·순환·보존 조건 누락 거부.
- 실제 입력·프롬프트·출력·실행 기록 변조와 오래된 배정·취소·교체·수신 완료 차단.
- 단계별 실제 파일 발행, 원문 보존, 기존 feature/refactor PlanSchema의 직접 계약 검사, 별도 출력 허용 정책으로 v2 결과 검증.
- 재발행 무변경, 기존 잠금 보존, rename 실패 주입 후 임시 묶음 정리·재시도, 저장 중 배정 변경의 공개 차단.
- 경로 이탈·관리 경로·크기 초과·junction·하드 링크 차단, CLI 오류의 원문/경로 비노출.
- 저장소의 모델 없는 발행 예제와 기존 v1/v2 계약·수신·실제 파일 예제.

기존 CLI 검사 기대값은 실행 봉투 v2의 `planning-traceability`로 변경하고 schemaVersion·modelCalled 검사도 추가했다. 단언을 삭제하거나 기존 결과를 새 PASS로 재사용하지 않았다.

## NOT_RUN

- 실제 Codex/Claude 모델의 계획 품질·비용·도구 제한: 합성 호스트만 사용했다. 사람이 지정한 호스트·모델로 별도 평가한다.
- code-agent 계획 배정·문서 반영·critic·승인 게이트 연결: 이번 독립 워커 변경 밖이며 다음 구현 단계다. code-agent 설치·CLI·상태·원장·대시보드를 사용하지 않았다.
- 운영 프로세스 강제 종료·재시작, 자동 잠금 회수, 전원 장애 내구성, 악의적인 동시 파일 교체에 대한 OS 격리: 실패 주입과 경합 fixture가 이 범위를 증명하지 않는다.
- 다른 프로젝트 전체 회귀·브라우저·성능·부하 검사는 실행하지 않았다.
