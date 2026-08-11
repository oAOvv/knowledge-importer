# Knowledge Importer

Knowledge Importer는 Windows의 로컬 문서·이미지와 공개 웹페이지를 Knowledge 루트에 안전하게 보존하고, 로컬 추출 또는 ChatGPT 구독 기반 Codex 분석 결과를 Obsidian 호환 Markdown으로 저장하는 데스크톱 앱입니다. 함께 패키징되는 Knowledge MCP는 Importer와 독립적으로 기존 Markdown을 읽고 검색하는 읽기 전용 STDIO 서버입니다.

현재 소스는 자동 테스트 122개, 타입 검사와 프로덕션 빌드를 통과했습니다. 이전 릴리스 후보는 NSIS 생성·재설치와 패키지 내부 MCP 검증을 통과했습니다. 개발 Electron에서는 공개 MDN 페이지의 실제 수집, `source` 원문 저장, 격리 HTML 정리, `document` Markdown 생성과 저장 원문 기반 재시도를 검증했습니다. 설치본에서 라이트·다크 모드 전환과 재실행 복원, `source/document` 저장·AI 가져오기·실행 중 취소, 데이터 전용 AI 경계, Obsidian 렌더링과 ChatGPT/Codex 데스크톱의 실제 MCP 호출까지 검증했습니다. 앱 전용 ChatGPT 로그아웃·재로그인과 깨끗한 Windows 10·11 설치는 사용자 결정으로 현재 범위에서 제외했습니다. 정확한 상태는 [VALIDATION.md](VALIDATION.md)를 기준으로 판단합니다.

## 주요 기능

- 기본 `C:\knowledge` 또는 사용자가 고른 Knowledge 루트와 임의 깊이 프로젝트
- 파일 선택·다중 선택·드래그 앤 드롭·개별 제거·전체 비우기
- 공개 HTTP·HTTPS HTML URL 입력, 다중 목록, 원문 snapshot과 정리된 Markdown 저장
- 원본만 복사, 로컬 변환, 로컬 변환 후 Codex 분석의 세 처리 모드
- TXT, MD, CSV, DOCX, XLSX, PPTX, PDF, JPG, JPEG, PNG, WEBP
- SHA-256 중복 확인, 원본·Markdown 충돌 정책, 비교·병합, 취소·재시도·AI 재분석
- SQLite 작업 이력과 앱 재실행 후 설정·이력 복원
- 라이트·다크 모드 전환, 시스템 테마 최초 적용과 사용자 선택 복원
- 표준 YAML Frontmatter, UTF-8 Markdown, 실제 존재를 확인한 상대 링크
- 프로젝트 폴더 태그, 최대 10개 내용 태그와 최대 5개 Obsidian 관련 문서 자동 연결
- ChatGPT 브라우저/디바이스 코드 로그인, 플랜·확인 가능한 사용량 표시
- Knowledge 루트에 제한된 읽기 전용 MCP 8개 도구

## 설치 및 첫 실행

1. [Knowledge Importer Setup 0.1.0.exe](release/Knowledge%20Importer%20Setup%200.1.0.exe)를 실행합니다.
2. 현재 설치 파일은 코드 서명이 없으므로 Windows가 게시자 경고를 표시할 수 있습니다. SHA-256은 [VALIDATION.md](VALIDATION.md)에 기록되어 있습니다.
3. 앱에서 Knowledge 루트를 선택하고 프로젝트 폴더를 고릅니다.
4. AI를 사용할 경우 ChatGPT 브라우저 로그인 또는 디바이스 코드 로그인을 완료합니다. API 키 입력이나 자동 전환은 없습니다.
5. 파일을 선택하거나 공개 웹페이지 URL을 추가하고 처리 모드를 정한 뒤 `가져오기 시작`을 실행합니다.

AI 분석 전에는 선택한 문서의 내용 또는 로컬 추출 데이터가 현재 로그인한 ChatGPT 워크스페이스의 Codex 처리에 사용될 수 있다는 안내가 표시됩니다. 회사 정책과 해당 워크스페이스의 데이터 정책을 확인한 뒤 실행하십시오.

AI 분석 턴에는 로컬 실행 환경·셸·파일 도구를 제공하지 않습니다. 추출 텍스트는 요청 본문으로, 필요한 이미지 사본은 명시적인 `localImage` 입력으로만 전달하며 이미지 사본은 분석 후 제거합니다. Codex가 프로젝트나 다른 로컬 파일을 임의로 탐색하는 방식에 의존하지 않으므로 AI 분석을 위한 UAC 승인은 필요하지 않습니다.

## 저장 구조

```text
<Knowledge 루트>
└── <임의 깊이 프로젝트>
    ├── source
    │   ├── 원본파일.ext
    │   └── host-page--urlhash--bodyhash.html
    └── document
        ├── 원본파일.md
        ├── host-page--urlhash--bodyhash.md
        └── assets
            └── 원본파일
```

앱은 입력 원본을 수정하거나 삭제하지 않으며 `.obsidian`을 건드리지 않습니다. SQLite에는 인증 토큰, API 키, 문서 전체 원문 또는 불필요한 AI 전체 응답을 저장하지 않습니다.

새 가져오기는 `source`와 `document`에만 저장합니다. 이전 버전이 만든 `원본`과 `문서`
폴더는 자동 이동·삭제하지 않으며 Desktop 결과 열기와 읽기 전용 MCP에서 계속 읽을 수
있습니다.

재시도와 한도 복구를 위해 로컬 추출 내용은 선택 프로젝트의 `.knowledge-importer\extractions`에 JSON으로 보존됩니다. 이 폴더는 MCP 검색·직접 읽기와 프로젝트 선택 목록에서 제외되지만 암호화 저장소는 아니므로 Knowledge 루트 자체의 Windows 접근 권한을 적절히 관리해야 합니다.

URL 가져오기는 로그인·쿠키·사용자 인증 없이 접근 가능한 공개 `text/html` 페이지만 지원합니다. JavaScript 실행, 사이트 순회, PDF·파일 다운로드, 사설망·localhost·특수 포트 접근은 지원하지 않습니다. URL 작업 재시도는 이미 보존한 `source` HTML을 사용하며 자동으로 다시 내려받지 않습니다.

## Knowledge MCP 연결

설치본의 MCP bundle은 Importer가 실행 중이지 않아도 동작합니다. 기존 Codex MCP 설정을 자동으로 바꾸지 않습니다. 백업, 추가할 TOML, 검증 및 되돌리기 절차는 [MCP-SETUP.md](MCP-SETUP.md)를 따르십시오.

제공 도구:

- `list_projects`
- `list_notes`
- `search_notes`
- `read_note`
- `get_note_metadata`
- `search_by_tag`
- `find_related_notes`
- `check_source_exists`

## 개발

요구 환경은 Windows 10·11, Node.js 22.12 이상, npm 11 이상입니다.

```powershell
npm install
npm test
npm run typecheck
npm run build
npm run dev
npm run verify:package
```

현재 환경처럼 조직 인증서가 Node 기본 CA에 없으면 해당 PowerShell 세션에서 `$env:NODE_OPTIONS = '--use-system-ca'`를 사용합니다. TLS 검증을 비활성화하지 않습니다.

Codex 실연동 검증은 ChatGPT 로그인이 필요하며 사용량을 소비할 수 있습니다.

```powershell
npm run verify:codex
npm run verify:codex:image
$env:KNOWLEDGE_CODEX_HOME = '<앱 userData>\codex-home'
npm run verify:codex:boundary
```

## 문서

- [요구사항](REQUIREMENTS.md)
- [계획](PLAN.md)
- [아키텍처](ARCHITECTURE.md)
- [기술 결정](DECISIONS.md)
- [테스트 계획](TEST-PLAN.md)
- [검증 결과와 요구사항 추적](VALIDATION.md)
- [MCP 연결](MCP-SETUP.md)
- [알려진 제한사항](KNOWN-LIMITATIONS.md)
- [보안 설명과 의존성 감사](SECURITY.md)
