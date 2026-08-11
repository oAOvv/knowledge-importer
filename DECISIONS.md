# 기술 결정 기록

기준일: 2026-07-24

OpenAI 관련 판단은 공식 문서와 현재 설치된 Codex runtime의 생성 schema·실행 응답을 함께 확인했다. 공식 URL이 `learn.chatgpt.com`으로 redirect되더라도 아래 `developers.openai.com` 주소는 공식 진입점이다.

## D-001 Codex App Server를 단일 연동 계층으로 사용

상태: 채택 및 실제 요청 검증 완료

App Server는 제품 통합을 위한 인증, 계정, 사용량, thread/turn, streaming event 인터페이스를 제공한다. SDK를 중복 사용하지 않고 App Server JSONL 클라이언트를 직접 구현한다.

검증:

- `initialize`, `account/read`, `account/rateLimits/read`
- ChatGPT 구독 세션의 text turn과 최종 Markdown
- `localImage` 입력이 있는 image turn

공식 근거:

- https://developers.openai.com/codex/app-server/
- https://developers.openai.com/codex/sdk/

## D-002 ChatGPT 로그인만 기본 인증으로 노출

상태: 채택

브라우저 로그인과 디바이스 코드 로그인을 구현한다. API key 입력, Responses API 직접 호출, 사용량 부족 시 API 과금으로 자동 전환하는 경로는 만들지 않는다. 앱 전용 `CODEX_HOME`에서 Codex의 공식 인증 저장 방식을 사용한다. Codex 자식 프로세스에는 부모의 API key·Azure key·custom endpoint·기존 `CODEX_HOME`·임의 `KNOWLEDGE_CODEX_PATH` 환경 변수를 전달하지 않는다.

공식 근거:

- https://developers.openai.com/codex/auth/
- https://developers.openai.com/codex/app-server/#authentication

## D-003 계정과 사용량은 App Server 응답만 표시

상태: 채택

`account/read`, account update와 `account/rateLimits/read`에 실제 포함된 값만 표시한다. 응답에 없는 workspace 이름, 남은 사용량, reset 시각은 추정하지 않는다. 로그인 만료·한도 도달은 원본과 추출 cache를 보존한 `AI 분석 대기`로 기록한다.

## D-004 AI 턴의 로컬 실행 환경을 제거해 데이터 전용 경계로 제한

상태: 채택 및 실제 model turn 경계 검증 완료

초기 설계는 `permissionProfile`과 elevated Windows sandbox로 batch별 임시 작업영역만 읽게 하는 방식이었다. 그러나 Codex 0.145.0의 현재 Windows 구현에서는 활성 프로필·정확한 작업 경로·elevated sandbox 전용 계정을 모두 확인한 뒤에도 일반 `Users`가 읽을 수 있는 같은 프로젝트 및 외부 합성 마커를 model turn과 `command/exec`가 읽었다. sandbox ACL 상태에도 루트 deny principal이 생성되지 않았다. 이 결과를 보안 경계 통과로 간주할 수 없으므로 설계를 변경했다.

최종 설계:

- 앱 전용 `CODEX_HOME`으로 사용자 전역 레거시 설정에서 격리
- 커스텀 `knowledge_importer_read`
- `thread/start.environments = []`, `turn/start.environments = []`로 로컬 실행 환경·셸·파일 도구 제거
- `agents.enabled = false`, `web_search = "disabled"`
- 추출 텍스트는 요청 본문으로만 전달
- 필요한 이미지 사본만 명시적인 `localImage` 입력으로 전달하고 분석 후 제거
- `:root = "deny"`, `:minimal = "read"`
- network disabled
- `thread/start.permissions`로 프로필 선택
- `approvalPolicy = "never"`
- 응답의 활성 프로필·`cwd`와 빈 `runtimeWorkspaceRoots` 검증
- AI 분석을 위한 UAC 또는 elevated sandbox setup 없음

실패에서 얻은 근거:

- 사용자 전역 config의 `sandbox_mode`가 permission profile보다 우선해 합성 외부 마커 읽기를 허용했다.
- 격리된 profile도 `unelevated` Windows fallback에서는 외부 마커 읽기를 막지 못했다.
- 앱 전용 home의 elevated sandbox에서도 `C:\knowledge`처럼 일반 `Users`가 읽을 수 있는 경로의 외부 마커가 노출됐다.
- 현재 runtime은 filesystem root deny를 별도 unreadable-root ACL로 materialize하지 않았고, 전용 sandbox 계정은 일반 `Users` 읽기 권한을 상속했다.
- 따라서 앱은 native 파일 ACL 경계에 의존하지 않고 AI 턴에 로컬 실행 환경을 제공하지 않는다.

검증:

- 무작위 합성 payload는 요청 본문에서 모델이 확인
- 모델에 같은 프로젝트와 프로젝트 밖 합성 파일 경로를 제시했으나 사용할 로컬 도구가 없어 모두 `BLOCKED`
- 같은 데이터 전용 모드에서 실제 text turn과 `localImage` turn 성공
- unit fake server가 thread/turn의 빈 `environments`, 비활성 agents/web search와 빈 runtime workspace roots를 검증

문서 내용은 신뢰하지 않으며 문서 내부 지시를 따르지 않도록 분석 지침에 명시한다. `verify:codex:native-profile`은 현재 Windows native profile의 한계를 재현하는 진단이며 제품 보안 통과 기준이 아니다.

공식 근거:

- https://developers.openai.com/codex/app-server/
- https://developers.openai.com/codex/permissions/
- https://developers.openai.com/codex/windows/windows-sandbox/

## D-005 로컬 npm Codex runtime을 패키지 의존성으로 고정

상태: 채택 및 패키지 포함 검증 완료

WindowsApps alias는 개발 프로세스에서 직접 실행 권한이 안정적이지 않았다. `@openai/codex@0.145.0`과 Windows binary package를 프로젝트 의존성으로 고정하고 App Server를 실행한다. electron-builder의 `asarUnpack`에 Codex package를 포함한다.

패키지 Electron에서는 `resources\app.asar.unpacked`의 고정된 Codex entry만 사용한다. 해당 파일이 없으면 작업 디렉터리의 `node_modules`나 PATH 실행 파일로 fallback하지 않고 시작을 실패 처리한다. 개발 runtime에서만 workspace package 탐색을 허용한다.

검증:

- 개발 App Server text/image 호출
- 패키지에 Codex Windows binary 포함
- 설치 bundle 구조 검사

Codex 버전을 올릴 때 App Server schema, permission profile, 로그인, text/image turn과 package를 모두 회귀 검증한다.

## D-006 Electron Main/Preload/Renderer 보안 경계

상태: 채택 및 빌드 검증 완료

`contextIsolation: true`, `nodeIntegration: false`, sandboxed Renderer를 사용한다. preload는 제한된 IPC만 노출하고 Main은 모든 입력을 Zod와 실제 경로로 재검증한다. Renderer는 파일 시스템·Node.js·쉘에 직접 접근하지 않는다.

## D-007 실제 Markdown 파일이 지식 원본

상태: 채택

Obsidian 호환성과 독립 MCP를 위해 본문은 UTF-8 Markdown에 저장한다. SQLite는 작업 이력과 최소 metadata만 보조한다. `.obsidian`은 수정하지 않는다.

## D-008 MCP는 독립형 읽기 전용 STDIO 서버

상태: 채택 및 자동 STDIO 검증 완료

ChatGPT 데스크톱 앱, Codex CLI와 IDE 확장이 같은 Codex host의 MCP 설정을 공유하고 로컬 STDIO를 지원하므로 독립 bundle을 패키지한다. 기존 `config.toml`은 앱이 자동 수정하지 않는다. 백업·diff·사용자 승인 후 `[mcp_servers.knowledge]`만 추가한다.

공식 근거:

- https://developers.openai.com/codex/mcp/
- https://developers.openai.com/codex/config-reference/

## D-009 Windows native 배포

상태: 패키지 생성 완료, clean Windows 설치 수동 검증 대기

Node.js 최소 버전은 Vite 요구와 호환되는 22.12로 두고, Electron 43 및 electron-builder NSIS로 설치 파일을 만든다. 실행 runtime과 MCP는 패키지 안에 포함돼 사용자 PC의 Node 설치에 의존하지 않는다. 현재 설치 파일은 코드 서명이 없다.

공식 근거:

- https://developers.openai.com/codex/windows/

## D-010 파일 변환은 로컬 library와 OOXML 우선

상태: 채택

회사 자료를 외부 무료 변환 서비스에 보내지 않는다. 검증된 local parsing이 있는 1차 형식만 성공 처리한다. 구형 Office/HWP는 원본 보존 후 unsupported/extraction failure로 기록한다.

PPTX는 OOXML 구조를 추출하지만 PowerPoint와 동일한 slide rendering은 보장하지 않는다. 스캔 PDF는 앞부분 렌더링을 AI 입력으로 사용할 수 있으나 local OCR engine은 포함하지 않는다. 이 차이는 [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)에 공개한다.

## D-011 프로젝트 저장 폴더는 source와 document를 사용

상태: 채택 및 자동 호환 회귀 완료

사용자 지정 구조에 맞춰 새 원본 사본은 `<프로젝트>\source`, 새 Markdown과 assets는
`<프로젝트>\document`에 저장한다. Frontmatter와 본문 원본 링크도 `../source/...`를
사용한다.

이전 버전이 만든 `원본`·`문서`에는 사용자 수정 Markdown과 검증 이력이 있을 수 있으므로
자동 이동·병합·삭제하지 않는다. 프로젝트 선택에서는 새·기존 네 폴더를 모두 내부 폴더로
제외한다. Desktop은 기존 결과를 열 수 있고 읽기 전용 MCP는 `document`와 기존 `문서`를
모두 인덱싱하되 `source`와 기존 `원본`의 Markdown은 거부한다. 새 쓰기와 과거 읽기
호환을 분리해 경로 충돌과 무단 데이터 변경을 피한다.

## 조사 도구 제약 기록

- 공식 Codex manual helper는 이 Windows 환경에서 인증서 revocation 확인 오류 `CRYPT_E_NO_REVOCATION_CHECK`로 실패했다.
- 세션에 OpenAI Docs MCP가 노출되지 않아 공식 `developers.openai.com` URL을 직접 열어 확인했다.
- npm registry와 electron-builder download는 Node 기본 CA에서 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`가 발생했으며 `--use-system-ca`로 Windows 신뢰 저장소를 사용해 해결했다. TLS 검증 비활성화는 사용하지 않았다.
