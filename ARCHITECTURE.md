# 아키텍처

## 구성

```text
apps/desktop
    Electron Main / Preload / React Renderer
apps/mcp-server
    독립형 읽기 전용 STDIO MCP
packages/core
    경로·복사·해시·작업 상태·SQLite·가져오기 오케스트레이션
packages/converters
    형식별 로컬 추출
packages/codex-client
    Codex App Server JSONL 클라이언트와 권한 프로필
packages/markdown
    Frontmatter·본문·상대 링크·Markdown 검증
packages/shared
    공통 타입과 IPC 계약
```

Importer와 MCP는 공통 경로 검증 코드를 재사용하지만 프로세스 의존성은 없다. Importer가 꺼져 있어도 MCP가 Markdown을 읽고, MCP가 꺼져 있어도 Importer가 변환한다.

## Electron 보안 경계

```text
React Renderer
    │  한정된 window.knowledge API
    ▼
Preload
    │  invoke/on 채널 allowlist
    ▼
Electron Main
    ├── Zod IPC 입력 검증
    ├── 공개 URL 수집과 SSRF 경계
    ├── Core import pipeline
    ├── 격리 HTML utility process
    ├── SQLite history
    └── Codex App Server client
```

- Renderer는 `contextIsolation: true`, `nodeIntegration: false`, sandbox 모드다.
- Renderer에 Node.js, 파일 시스템, 쉘 객체를 공개하지 않는다.
- Main이 모든 경로를 다시 계산하고 Knowledge 루트·선택 프로젝트 관계를 검증한다.
- 추출 미리보기는 `.knowledge-importer\extractions`, Markdown 미리보기는 `document`,
  파일 열기는 `source`·`document`의 허용 형식으로 재제한한다. 기존 `원본`·`문서`는
  읽기 호환만 유지한다.
- 결과 폴더 열기는 `document` 또는 기존 `문서` 디렉터리만 OS에 전달한다.
- production CSP는 외부 connect와 `file:` image source를 허용하지 않고 Renderer의 새 창은 항상 거부한다.
- 긴 파일·AI 작업은 비동기 상태 이벤트로 전달해 Renderer 이벤트 루프를 막지 않는다.

## 가져오기 파이프라인

1. 입력 파일, Knowledge 루트, 프로젝트 실제 경로 검증
2. 프로젝트 아래 `source`, `document`와 내부 metadata 폴더 보장
3. 파일별 작업 레코드 생성
4. 원본 충돌 정책 결정
5. 임시 복사와 SHA-256 계산 후 원본 원자적 확정
6. 형식별 로컬 추출과 추출 cache 보존
7. 처리 모드가 AI이면 동의·계정·한도 확인
8. 추출 텍스트와 필요한 이미지 사본만 명시적 입력으로 전달하고 로컬 실행 환경 없는 Codex 분석
9. 프로그램이 최종 Markdown 본문, Frontmatter와 링크 조립
10. YAML, 구조, 빈 결과, 모든 로컬 링크와 루트 경계 검증
11. 기존 Markdown의 마지막 알려진 hash와 현재 hash 비교
12. 임시 파일 flush 후 원자적 rename
13. SQLite 메타데이터 갱신과 UI 상태 이벤트 발행

파일 하나가 실패하거나 취소돼도 다른 파일 작업은 계속된다. 원본 복사가 끝난 뒤 발생한 추출·로그인·한도·AI 오류는 복사 경로, 추출 cache와 hash를 결과에 남긴다.

### 공개 URL 파이프라인

1. Renderer URL 목록을 별도 `import:urls` IPC schema로 검증
2. Core에서 URL 형식·scheme·credential·port·hostname 검사
3. 모든 A/AAAA가 공인 주소인지 확인하고 검증한 IP snapshot에 연결 고정
4. TLS hostname/SNI 검증을 유지하면서 실제 socket remote IP를 snapshot과 재대조
5. redirect마다 2~4단계를 다시 수행하고 제한 시간·header·body·MIME을 검사
6. 응답 body bytes를 임시 파일에 기록한 뒤 SHA-256 검증과 함께 `source`에 원자적 복사
7. 별도 Electron utility process에서 Readability 본문 선택, DOMPurify 정제와 Turndown 변환
8. URL provenance가 포함된 Frontmatter와 로컬 원본 상대 링크를 조립해 `document`에 저장
9. 재시도는 `source` snapshot을 임시 입력으로 복사해 7~8단계만 다시 수행

수집기는 Renderer·utility process와 분리된 Main/Core에 있고, HTML parser process에는 네트워크 요청 기능을 전달하지 않는다.

## 파일 형식

- TXT·MD: 인코딩 감지 후 의미와 Markdown 구조 보존
- CSV: 구분자·인코딩 감지, 열·통계·표본 중심
- DOCX: 문단·목록·표·링크·각주·이미지의 OOXML/Mammoth 추출
- XLSX: 시트·범위·값·표시 형식·날짜·수식·병합 셀
- PPTX: 슬라이드·도형 텍스트·표·노트·내장 이미지 OOXML 추출
- PDF: 페이지별 텍스트와 표, 스캔 판단, 필요 시 앞부분 렌더링
- JPG·JPEG·PNG·WEBP: metadata와 원본 상대 링크, AI 모드의 `localImage`
- 공개 HTML URL: 원문 bytes 보존, Readability·DOMPurify·Turndown 기반 본문 Markdown

구형 Office와 HWP 계열은 원본을 보존하되 지원 성공으로 기록하지 않는다.

## Codex 인증과 권한 경계

앱은 `@openai/codex@0.145.0`의 `codex app-server`를 stdio JSONL로 실행한다.

계정용 App Server:

- Electron `userData\codex-home`을 전용 `CODEX_HOME`으로 사용
- ChatGPT 브라우저 로그인과 디바이스 코드 로그인
- `account/read`, account update, `account/rateLimits/read`
- API 키 입력·자동 전환 없음

분석용 App Server:

- 같은 앱 전용 인증 저장소를 공유
- 추출 텍스트는 요청 본문으로 전달하고 필요한 이미지 사본만 파일별 하위 작업영역에 staging해 명시적인 `localImage` 입력으로 전달
- source·document·기존 추출 cache는 AI 입력으로 전달하지 않음
- 파일별 작업영역과 batch 작업영역은 분석 완료·실패·취소 후 제거
- `initialize.capabilities.experimentalApi = true`
- `thread/start.permissions = "knowledge_importer_read"`
- `thread/start.environments = []`, `turn/start.environments = []`
- `thread/start.config.agents.enabled = false`
- `thread/start.config.web_search = "disabled"`
- 응답의 `activePermissionProfile`, `cwd`, 빈 `runtimeWorkspaceRoots` 검증
- `approvalPolicy = "never"`
- 네트워크 비활성화
- 취소 시 `turn/interrupt`

주입하는 프로필의 핵심은 다음과 같다.

```toml
default_permissions = "knowledge_importer_read"

[permissions.knowledge_importer_read.filesystem]
":root" = "deny"
":minimal" = "read"

[permissions.knowledge_importer_read.network]
enabled = false
```

현재 Codex 0.145.0의 Windows native permission profile만으로는 일반 사용자에게 읽기 가능한 경로의 외부 읽기를 차단하지 못한 실측 결과가 있었다. 따라서 permission profile의 파일 ACL을 주 경계로 사용하지 않고, App Server가 정의한 빈 `environments`로 AI 턴에서 로컬 실행 환경 자체를 제거한다. 사용자 전역 `config.toml` 영향은 앱 전용 `CODEX_HOME`으로 분리한다. Codex는 파일을 저장하지 않고 최종 Markdown 문자열만 반환한다.

## 경로와 링크 보안

- `path.resolve`, `fs.realpath`, `path.relative`로 문자열 경로와 실제 경로를 모두 검증한다.
- 절대 경로, `..` 이탈, 다른 drive, 예약 이름과 루트 밖 symlink를 거부한다.
- 선택 프로젝트의 쓰기는 그 프로젝트의 `source`, `document`, metadata 하위로 제한한다.
- 기존 `원본`·`문서`는 자동 이동·삭제하거나 새 쓰기 대상으로 사용하지 않는다.
- 쓰기 폴더를 만들기 전 가장 가까운 기존 조상의 실제 경로를 검사하고 생성 후 다시 검사해 junction 우회를 막는다.
- 생성 Markdown의 링크 scanner는 fenced code와 inline code를 건너뛰고 일반 링크·이미지 링크와 HTML media 경로를 찾는다.
- 자동 로드되는 원격 image embed, 활성 HTML, `file:` URL, 손상된 URI, 누락 대상, root traversal과 symlink escape는 저장 전에 거부한다.
- 링크 segment별 URL encoding으로 `#`, `?`, 공백이 파일명 의미를 잃지 않게 한다.
- `.obsidian`은 프로젝트 후보·쓰기 대상에서 제외한다.

## 저장, 충돌과 이력

- 원본과 Markdown은 같은 대상 디렉터리의 임시 파일에 쓰고 flush·검증 뒤 rename한다.
- 기존 Markdown은 최초 관찰 hash를 저장하며 외부 변경이 있으면 사용자 정책 없이 덮어쓰지 않는다.
- 취소, 덮어쓰기, 새 버전, 비교, 병합 정책을 파일별로 적용한다.
- Markdown 충돌은 원본 교체 전에 결정한다. 비교·병합·덮어쓰기의 새 추출 assets는 action·source hash가 포함된 별도 폴더를 사용해 기존 링크 대상을 바꾸지 않는다.
- 병합은 생성 필수 Frontmatter를 갱신하되 기존 사용자 정의 필드·태그와 본문을 보존한다.
- SQLite에는 경로·크기·hash·상태·오류·시각·재시도·Codex thread ID·converter·결과 상태와 URL provenance만 저장한다.
- 인증 token, API key, 문서 전체 원문, 불필요한 AI 전체 응답은 저장하지 않는다.

## 읽기 전용 MCP

MCP는 요청 시 Markdown과 Frontmatter를 파일에서 읽는다. SQLite나 Importer 프로세스에 의존하지 않는다.

- 루트의 실제 경로를 시작 시 확정한다.
- 절대 경로·순회·루트 밖 symlink를 거부한다.
- `source`, 기존 `원본`, `assets`, `.obsidian`, `.knowledge-importer`는 Markdown index와 직접 읽기에서 제외한다.
- `document`를 기본 문서 폴더로 인덱싱하고 기존 `문서`도 읽기 호환한다.
- malformed YAML은 문서 읽기 전체 실패 대신 빈 metadata로 처리한다.
- 8개 도구는 목록·검색·읽기·metadata·tag·related·source existence만 제공한다.
- 파일 쓰기, 삭제, 이동, shell/process 실행 기능은 없다.
