# 책임과 연동

| 프로젝트 | 책임 |
|---|---|
| master-agent | 전체 목표·범위·프로젝트 배정·의존성·완료 |
| agent-planning | 요구 분석·설계·구현 및 테스트 계획 |
| code-agent | 프로젝트 절차·잠금·호스트·구현·테스트 실행·증거 |
| agent-review | 계획과 구현의 독립 검토·추가 근거 요청 |
| agent-knowledge | 출처·버전·상태가 있는 문서 검색 |

code-agent는 명시적으로 선택한 `planning worker <ID>`에서 이 프로젝트를 호출한다. critic 작업은 같은 명령에서 agent-review로 배정한다. master-agent 직접 호출은 후속 작업이다.

## 내부 역할

- `roles/requirements.md`: 원문 요구·범위·보존 조건·수락 기준.
- `roles/design.md`: 영향 조사·대안·변경 경계·외부 계약.
- `roles/plan.md`: 파일·작업 순서·검증 계획.

code-agent의 분석·설계·계획 배정은 선택 어댑터로 연결되어 있다. 프로젝트 내부 계획과 master의 프로젝트 간 배정은 구분한다.

## 상태와 권한

전체 목표 상태는 master-agent, 프로젝트 작업·승인 상태는 code-agent가 소유한다. 이 프로젝트는 요청의 산출물만 반환하며 승인·완료·단계 상태를 직접 변경하지 않는다.

validate·prepare-acceptance는 지정한 JSON만 읽는다. verify 명령과 prepare-verified-acceptance는 호출자의 정책에 허용된 실제 참조 파일도 읽는다. 파일·상태·권한은 쓰지 않으며 모델이나 외부 명령을 실행하지 않는다. 정책은 요청과 별도의 신뢰 입력이고 실제 워커의 도구·쓰기 권한 강제는 실행 호스트가 맡는다.

호스트 실행과 한계는 [실행 계약](../../code-agent/doc/worker-execution.md)을 따른다. 제한된 옵션과 관찰 검사는 OS 격리 증명을 대신하지 않는다. 실행 성공은 최신 배정의 수신이나 승인과 다르다.

agent-knowledge 검색 결과는 근거로 취급한다. 실행 증거나 완료 판정으로 승격하지 않는다. 필수 정책은 고정 참조로 전달하고 보충 자료를 검색한다.

## 구현 상태와 후속 순서

역할 지침, v1/v2 계약, 공통 binding 변환, 배정·중복·취소·경합 검사와 실제 참조 파일 검증을 제공한다. code-agent/packages/worker-contracts의 공통 파일 검증기를 사용하며 수신 상태·접근 정책·고정 스냅샷은 호출자가 소유한다. 독립 worker-runtime이 Codex·Claude 호출과 관찰 기록을 제공한다. execute는 검증한 UTF-8 바이트를 전달하고 구조화 초안의 원문·근거·연결을 검사한다. publish는 별도 쓰기 정책과 현재 배정을 대조하여 새 묶음을 발행하고 v2 결과로 변환한다. [발행 계약](publication.md)을 따른다.

[실제 모델 예제](../examples/execution/README.md)에서 합성 주문 취소 정책으로 Claude Sonnet의 요구·설계·계획 초안을 검사했다. master-agent의 격리된 할인 예제도 사후 대조했다. 선택한 지식 참조와 완료 조건으로 요구 초안을 생성했다. 이 검사는 운영 배정이나 승인을 변경하지 않는다. 대표 업무 전반에 대한 검증은 남아 있어 `liveQualityValidated`는 false다.

1. 실제 업무의 대표 사례와 다른 호스트에서 품질을 검증한다.
2. 선택 워커의 기본 담당 전환 여부를 결정하고 전체 승인 흐름을 실제 호스트로 검증한다.
3. 역할별 지식 검색·도구 정책·master 관측을 연결한다.
4. 기존 역할과 비교하여 요구 누락·재작업·실행 시간·모델 비용을 측정한다.

배정 식별자·해시 매핑은 [공통 인계 계약](../../code-agent/doc/worker-handoff.md)에 정의했다. 문서·plan.json 변환·독립 묶음 발행·실행과 발행 전체를 대조하는 수신 제안은 구현됐다. 별도 배정·읽기 정책으로 발행 문서를 agent-review의 계획 검토 계약에 넘기는 합성 검사도 제공한다. code-agent의 critic 선택 명령은 현재 문서로 독립 검토를 실행하고 지적·질문을 수신한다. 실제 검토 품질의 증명은 아니다.

상세 요구·설계·기능·재현 필드를 문서로 렌더하고, 현재 역할의 문서만 workDocuments로 제공한다. code-agent의 읽기 전용 변환 함수가 기존 지시서 ID를 연결하고 기존 완료 hook의 문서 게이트로 검사한다. 02 영향 분석과 선행 문서는 덮어쓰지 않는다.

code-agent의 선택 어댑터는 고정 입력·워커 배정·실행·발행 검증·잠금 수신·질문·다중 문서 반영과 복구를 담당한다. [운영 계약](../../code-agent/doc/planning-worker.md), [작성 워커 검증](../../code-agent/doc/reviews/2026-12-01-planning-worker-validation.md), [독립 critic 검증](../../code-agent/doc/reviews/2026-12-02-planning-critic-validation.md)을 따른다. 문서 검사 통과나 critic의 no-findings만으로 승인·단계 이동하지 않는다. 실행 봉투와 기존 내부 상태 JSON을 직접 교환하지 않는다.
