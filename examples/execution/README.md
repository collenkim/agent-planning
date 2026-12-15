# 호스트 실행 예제

[공통 실행 계약](../../../code-agent/doc/worker-execution.md)을 먼저 읽는다. host.example.json의 실행 경로·모델은 자리표시자이며 설치 환경에 맞게 별도 host.json을 작성한다. Claude를 사용할 때는 kind: claude와 해당 절대 실행 경로·모델을 지정한다.

```powershell
node dist/src/cli.js preflight host.json
$env:CODE_AGENT_LIVE_EVAL = '1'
node examples/execution/run.mjs host.json
```

preflight는 버전만 확인하고 모델을 호출하지 않는다. run.mjs는 실제 모델을 호출하므로 수동 opt-in이 필요하다. 환경 변수가 없으면 NOT_RUN을 반환한다. 저장소의 examples/artifacts/input.md 한 파일만 허용하며 예제 요청의 phase를 requirements로 바꿔 요구 분석을 실행한다. 설계·계획에는 선행 requirements/design 입력이 별도로 필요하다. 사용자 작업이나 승인 상태를 저장하지 않는다. JSON 출력의 초안·판정과 실행 기록을 별도로 검토한다.

계획 출력의 publication: pending은 문서 발행이 남았다는 뜻이다. 이후 publish가 성공해도 수신·승인은 별도다. [발행 예제](../publication/README.md)를 참고한다. 자동 시험은 이 스크립트 대신 모의 호스트를 사용한다.

## 실제 모델의 합성 사례 검사

빌드한 뒤 PowerShell에서 호스트 설정 파일을 지정한다. 실제 모델을 호출하며 비용이 발생할 수 있다. `CODE_AGENT_LIVE_EVAL=1`이 없으면 실행을 거부한다.

```powershell
$env:CODE_AGENT_LIVE_EVAL = "1"
node examples/execution/quality.mjs host.json
```

주문 취소 정책의 각 항목을 원문 자료로 제공한다. 요구·설계·계획 초안을 순서대로 생성하고 각 실행을 다시 검증한다. 타인 주문 거부, 기존 상태 보존, 허용 시 취소 처리, 변경 파일 두 개와 수용 기준·작업·테스트 연결을 확인한다. 2026-12-15 Claude Sonnet 실행에서 세 단계 모두 `ready`였다. 정책이 불명확한 `run.mjs` 예제는 `needs-decision`을 반환했다.

출력의 `root`가 이번 임시 결과 폴더다. 발행·수신 상태를 바꾸지 않는다. 이 사례로 전체 모델의 품질을 보증하지 않는다.
