# 산출물 발행 예제

빌드 후 `node examples/publication/run.mjs`를 실행한다. 합성 요구와 합성 실행 봉투로 실제 임시 파일 발행·v2 결과 변환·같은 결과 재발행·전체 묶음 재검증·수신 제안·저장 직전 CAS·중복 수신 차단을 확인한다. 모델을 호출하지 않으며 종료할 때 자신이 만든 임시 폴더만 지운다. 실제 상태를 저장하지 않아 callerState는 pending이고 제안의 proposedState만 accepted다.

운영 호출자는 `execute`에서 직접 받은 봉투와 신뢰하는 입력 정책·현재 배정·별도 발행 정책을 사용한다. 임의 JSON의 해시 일치만으로 실제 실행을 인증하지 않는다. [발행 계약](../../docs/publication.md)을 따른다.

예제의 documentation은 상세 요구 필드를 보여주며 preparedDocumentFiles에는 요구 담당의 01-requirements.md만 나온다. 기존 작업에 저장하지 않는다. 요구·설계·feature/refactor/fix 계획을 실제 문서 게이트에 전달하는 합성 검사는 tests/work-documents.test.ts에 있다.
