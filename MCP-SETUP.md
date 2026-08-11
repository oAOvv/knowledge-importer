# Knowledge MCP 연결

Knowledge MCP는 로컬 STDIO 서버다. Importer가 실행 중이지 않아도 Knowledge 루트의
`document` 폴더와 기존 `문서` 폴더에 있는 Markdown을 직접 읽는다.
쓰기·삭제·이동·쉘 실행 도구는 제공하지 않는다.

OpenAI 공식 문서에 따르면 ChatGPT 데스크톱 앱, Codex CLI, IDE 확장은 같은 Codex host의 MCP 설정을 공유하고 로컬 STDIO 서버를 지원한다. 설정은 `config.toml`의 `[mcp_servers.<name>]`에 `command`와 `args`로 추가한다. 참고: [Codex MCP](https://developers.openai.com/codex/mcp/), [Codex config reference](https://developers.openai.com/codex/config-reference/).

이 프로젝트와 설치 프로그램은 사용자 설정을 자동으로 수정하지 않는다. 다음 절차로 기존 서버를 보존하면서 새 항목만 수동 추가한다.

## 설치본

현재 NSIS는 사용자 단위 설치다. 기본 설치 위치는 다음 형태다.

```text
C:\Users\<Windows 사용자명>\AppData\Local\Programs\Knowledge Importer
```

먼저 PowerShell에서 실제 위치를 확인한다.

```powershell
$knowledgeInstall = Join-Path $env:LOCALAPPDATA 'Programs\Knowledge Importer'
Get-Item -LiteralPath (
    Join-Path $knowledgeInstall 'Knowledge Importer.exe'
), (
    Join-Path $knowledgeInstall 'resources\mcp-server.cjs'
)
```

설치 시 위치를 바꿨다면 해당 절대 경로를 사용한다. 설치본의 Electron 실행 파일을 `ELECTRON_RUN_AS_NODE=1`로 시작하면 GUI 대신 MCP bundle만 실행된다. 쉘이나 `.cmd` 인용 규칙에 의존하지 않는다. 기본 Knowledge 루트는 `C:\knowledge`다.

### 1. 기존 설정 백업

Codex와 ChatGPT 데스크톱 앱을 종료한 뒤 PowerShell에서 실행한다.

```powershell
$codexConfig = Join-Path $env:USERPROFILE '.codex\config.toml'
$backupStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (Test-Path -LiteralPath $codexConfig) {
    Copy-Item -LiteralPath $codexConfig -Destination "$codexConfig.$backupStamp.bak"
}
```

백업 파일이 생성됐는지 확인한다. 기존 `[mcp_servers.*]` 블록은 삭제하거나 이름을 바꾸지 않는다.

### 2. 추가할 블록 미리보기

아래 `<Windows 사용자명>`을 실제 값으로 바꾼 기본 설치 경로 예시:

```toml
[mcp_servers.knowledge]
command = "C:\\Users\\<Windows 사용자명>\\AppData\\Local\\Programs\\Knowledge Importer\\Knowledge Importer.exe"
args = [
    "C:\\Users\\<Windows 사용자명>\\AppData\\Local\\Programs\\Knowledge Importer\\resources\\mcp-server.cjs",
    "--root",
    "C:\\knowledge"
]
startup_timeout_sec = 20
tool_timeout_sec = 60
enabled = true

[mcp_servers.knowledge.env]
ELECTRON_RUN_AS_NODE = "1"
```

다른 Knowledge 루트를 사용하려면 환경 변수를 추가한다.

```toml
[mcp_servers.knowledge]
command = "C:\\Users\\<Windows 사용자명>\\AppData\\Local\\Programs\\Knowledge Importer\\Knowledge Importer.exe"
args = [
    "C:\\Users\\<Windows 사용자명>\\AppData\\Local\\Programs\\Knowledge Importer\\resources\\mcp-server.cjs",
    "--root",
    "D:\\my-knowledge"
]
startup_timeout_sec = 20
tool_timeout_sec = 60
enabled = true

[mcp_servers.knowledge.env]
ELECTRON_RUN_AS_NODE = "1"
```

동일한 `[mcp_servers.knowledge]`가 이미 있으면 새 블록을 중복 추가하지 말고 기존 항목과 경로를 비교한다.

### 3. 사용자 승인 후 병합

`%USERPROFILE%\.codex\config.toml`의 마지막에 위 블록만 추가한다. 저장 전 diff에서 다음을 확인한다.

- 기존 전역 설정과 기존 MCP 블록이 그대로 남아 있음
- `knowledge` 블록 하나만 추가됨
- 실행 파일, MCP bundle과 Knowledge 루트가 실제 절대 경로임
- API 키나 인증 토큰이 들어가지 않음

### 4. 연결 확인

```powershell
codex mcp list
```

그 다음 ChatGPT 데스크톱 앱 또는 Codex를 다시 시작한다. 도구 목록에 다음 8개가 보여야 한다.

```text
list_projects
list_notes
search_notes
read_note
get_note_metadata
search_by_tag
find_related_notes
check_source_exists
```

합성 문서로 다음을 확인한다.

1. `list_projects`로 프로젝트 조회
2. `search_notes`로 키워드 검색
3. `read_note`로 Markdown 읽기
4. `get_note_metadata`와 `search_by_tag`
5. `check_source_exists`로 상대 원본 확인
6. `../`, 절대 경로, Knowledge 밖 symlink 입력이 거부되는지 확인

## 개발 빌드

먼저 MCP bundle을 만든다.

```powershell
node apps\mcp-server\scripts\build.mjs
```

설정 예:

```toml
[mcp_servers.knowledge_dev]
command = "C:\\Program Files\\nodejs\\node.exe"
args = [
    "C:\\Users\\PC\\Documents\\Knowledge Importer\\apps\\mcp-server\\dist\\server.cjs",
    "--root",
    "C:\\knowledge"
]
startup_timeout_sec = 20
tool_timeout_sec = 60
enabled = true
```

Node.js 위치와 저장소 경로는 해당 PC의 실제 절대 경로를 사용한다.

## 되돌리기

추가했던 `[mcp_servers.knowledge]` 블록만 제거하고 앱을 다시 시작한다. 문제가 생겼다면 현재 `config.toml`을 별도 보관한 뒤 앞서 만든 `.bak` 파일을 원래 이름으로 복원한다. 다른 MCP 서버 설정은 삭제하지 않는다.

## 보안 특성

- 서버는 시작 시 확정한 Knowledge 루트의 실제 경로만 사용한다.
- 절대 경로, `..` 순회, 루트 밖 symlink를 거부한다.
- `document`와 기존 `문서` 내부의 Markdown만 검색 인덱스와 직접 읽기에 포함한다.
- `source`, 기존 `원본`, 그 밖의 임의 폴더, `assets`, `.obsidian`,
  `.knowledge-importer`의 Markdown은 검색 인덱스와 직접 읽기에서 제외한다.
- 도구는 파일을 생성·수정·삭제하지 않으며 프로세스나 쉘을 실행하지 않는다.
- malformed Frontmatter는 서버 전체 실패 대신 메타데이터가 없는 문서로 처리한다.
