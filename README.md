<div align="center">
  <img src="apps/desktop/resources/icon.png" alt="Knowledge Importer icon" width="96" />

  <h1>Knowledge Importer</h1>

  <p><strong>원본은 안전하게 보존하고, 지식은 탐색 가능한 Markdown으로 만듭니다.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/platform-Windows-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
    <img src="https://img.shields.io/badge/runtime-Electron-47848F?style=for-the-badge&logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/license-MIT-6E40C9?style=for-the-badge" alt="MIT License" />
  </p>

  <p>
    <a href="#핵심-흐름">핵심 흐름</a> ·
    <a href="#주요-기능">주요 기능</a> ·
    <a href="#빠른-시작">빠른 시작</a> ·
    <a href="#knowledge-mcp">Knowledge MCP</a> ·
    <a href="#문서-안내">문서 안내</a>
  </p>
</div>

---

**Knowledge Importer**는 Windows에서 문서·이미지·공개 웹페이지를 Knowledge 루트에 보존하고,
Obsidian 호환 Markdown으로 정리하는 데스크톱 앱입니다. 원본은 변경하지 않으며, 로컬 변환만으로
완결하거나 필요할 때만 ChatGPT 구독 기반 Codex 분석을 선택할 수 있습니다.

함께 패키징되는 **Knowledge MCP**는 Importer가 실행 중이지 않아도 Markdown을 읽고 검색하는
읽기 전용 STDIO 서버입니다.

| 원본 보존 | 로컬 우선 | 선택적 AI | 연결 가능한 지식 |
| --- | --- | --- | --- |
| 원본을 `source/`에 안전하게 복사 | 변환·검증·저장은 로컬에서 처리 | 명시적 동의 후에만 Codex 분석 | Frontmatter·태그·관련 문서 링크 생성 |

## 핵심 흐름

```mermaid
flowchart LR
    Input["문서 · 이미지 · 공개 웹페이지"] --> Importer["Knowledge Importer"]
    Importer --> Source["원본 보존\nsource/"]
    Importer --> Extract["로컬 추출\n형식별 Converter"]
    Extract --> Mode{"처리 모드"}
    Mode -->|"로컬 변환"| Markdown["Obsidian 호환 Markdown\ndocument/"]
    Mode -->|"Codex 분석"| AI["전용 인증 · 명시적 입력 · 로컬 실행 환경 없음"]
    AI --> Markdown
    Markdown --> MCP["Knowledge MCP\n읽기 전용 탐색 · 검색"]
```

### 저장 결과

```text
<Knowledge 루트>
└── <프로젝트>
    ├── source/                 # 변경하지 않은 원본 사본과 URL snapshot
    ├── document/               # YAML Frontmatter가 포함된 Markdown
    │   └── assets/             # 문서에 필요한 로컬 에셋
    └── .knowledge-importer/    # 추출 cache와 작업 metadata
```

`.knowledge-importer/`는 로컬 작업 데이터이며 Git에서 제외됩니다.

## 주요 기능

| 영역 | 제공 기능 |
| --- | --- |
| **가져오기** | 파일 다중 선택, 드래그 앤 드롭, 최대 50개의 공개 HTTP·HTTPS URL, 항목별 취소·재시도 |
| **지원 형식** | TXT, MD, CSV, DOCX, XLSX, PPTX, PDF, JPG, JPEG, PNG, WEBP |
| **지식화** | YAML Frontmatter, UTF-8 Markdown, SHA-256 중복 확인, 내용 태그, 최대 5개 관련 문서 연결 |
| **충돌 제어** | 원본·Markdown 충돌 감지, 비교·병합·새 버전·덮어쓰기 정책, 원자적 저장 |
| **작업 이력** | SQLite 기반 작업 상태·오류·재시도·변환 결과 복원 |
| **사용성** | 라이트·다크 모드, 시스템 테마 초기 적용, 설정과 이력 복원 |
| **AI 분석** | ChatGPT 브라우저 또는 디바이스 코드 로그인, 플랜·확인 가능한 사용량 표시, 한도 도달 시 로컬 결과 보존 |

## 구조 한눈에 보기

```mermaid
flowchart TB
    Renderer["React Renderer"] --> Preload["Preload\n제한된 IPC API"]
    Preload --> Main["Electron Main\nZod 입력 검증 · 경로 검증"]
    Main --> Core["Core\n가져오기 오케스트레이션 · 이력"]
    Core --> Converters["Converters\n문서 · 이미지 · HTML 추출"]
    Core --> Markdown["Markdown\nFrontmatter · 링크 검증"]
    Core --> History[("SQLite History")]
    Main --> Codex["Codex Client\n전용 인증 · 데이터 경계"]
    MCP["MCP Server\n독립형 읽기 전용 STDIO"] --> Markdown
```

```text
apps/
├── desktop/                    # Electron Main · Preload · React Renderer
└── mcp-server/                 # 독립형 읽기 전용 MCP 서버

packages/
├── core/                       # 경로, 복사, 해시, 이력, 가져오기 흐름
├── converters/                 # 파일 형식별 로컬 추출기
├── codex-client/               # Codex App Server JSONL 클라이언트
├── markdown/                   # Markdown·Frontmatter·상대 링크 검증
└── shared/                     # 공통 타입과 IPC 계약
```

## 설계 원칙과 보안 경계

- **원본 불변성** — 선택한 원본 파일을 수정하거나 삭제하지 않습니다. 임시 파일 검증 뒤 원자적으로 저장합니다.
- **Renderer 격리** — `contextIsolation: true`, `nodeIntegration: false`를 사용하며 파일 시스템과 쉘은 Renderer에 노출하지 않습니다.
- **공개 URL 제한** — credential·사설망·loopback 주소를 차단하고, DNS·redirect·실제 연결 IP·MIME·크기·시간을 검증합니다.
- **AI 데이터 경계** — API 키 입력이나 자동 전환은 없으며, 동의한 추출 텍스트와 필요한 이미지 사본만 명시적으로 전달합니다. 분석 턴에는 로컬 실행 환경·네트워크·에이전트·웹 검색을 제공하지 않습니다.
- **읽기 전용 MCP** — MCP는 Markdown을 읽고 검색할 뿐 파일 쓰기·삭제·이동·셸 실행 기능을 제공하지 않습니다.

상세한 경계와 검증 방식은 [보안 설명](SECURITY.md)과 [아키텍처](ARCHITECTURE.md)를 참고하세요.

## 빠른 시작

### 요구 환경

- Windows 10 또는 11
- Node.js 22.12 이상
- npm 11 이상

### 소스에서 실행

```powershell
npm install
npm run dev
```

### 검증과 패키징

```powershell
npm test
npm run typecheck
npm run build
npm run verify:package
npm run package:windows
```

패키징된 설치 파일은 GitHub Releases에 별도로 배포합니다.

## 사용 방법

1. Knowledge 루트를 선택하고 그 아래의 프로젝트 폴더를 고릅니다.
2. 파일을 추가하거나 공개 웹페이지 URL을 입력합니다.
3. `원본만 복사`, `로컬 변환`, `로컬 변환 후 Codex 분석` 중 처리 모드를 선택합니다.
4. `가져오기 시작`을 실행합니다.
5. `source/`의 원본과 `document/`의 Markdown을 Obsidian 또는 원하는 도구에서 탐색합니다.

> [!IMPORTANT]
> Codex 분석을 선택하면 안내와 동의 후, 선택한 문서의 추출 데이터가 현재 로그인한 ChatGPT
> 워크스페이스에서 처리될 수 있습니다. 조직의 데이터 정책을 확인한 뒤 사용하세요.

## Knowledge MCP

Knowledge MCP는 설정된 Knowledge 루트의 Markdown을 직접 읽는 독립형 서버입니다. Importer와
SQLite에 의존하지 않으며 다음 8개 읽기 전용 도구를 제공합니다.

`list_projects` · `list_notes` · `search_notes` · `read_note` · `get_note_metadata` ·
`search_by_tag` · `find_related_notes` · `check_source_exists`

연결·백업·되돌리기 절차는 [Knowledge MCP 연결 안내](MCP-SETUP.md)를 참고하세요.

## 문서 안내

| 문서 | 내용 |
| --- | --- |
| [요구사항](REQUIREMENTS.md) | 기능·비기능 요구사항과 상태 정의 |
| [아키텍처](ARCHITECTURE.md) | Electron 경계, 가져오기·URL·Codex·MCP 흐름 |
| [기술 결정](DECISIONS.md) | 주요 설계 선택과 이유 |
| [테스트 계획](TEST-PLAN.md) | 자동·수동 검증 범위 |
| [보안 설명](SECURITY.md) | 신뢰 경계, 통제, 의존성 감사 |
| [알려진 제한사항](KNOWN-LIMITATIONS.md) | 플랫폼·파일 형식·Codex·MCP 제약 |
| [MCP 설정](MCP-SETUP.md) | Codex에 Knowledge MCP를 연결하는 방법 |

## 현재 범위

- Windows 전용 데스크톱 앱입니다.
- DOC, XLS, PPT, HWP, HWPX는 검증된 로컬 처리 경로가 마련되기 전까지 지원하지 않습니다.
- 로그인·쿠키·JavaScript 실행이 필요한 웹사이트, PDF·파일 다운로드, 사설망 주소는 공개 URL 가져오기 대상이 아닙니다.
- 설치 파일은 코드 서명 전까지 Windows 게시자 경고가 표시될 수 있습니다.

## License

이 프로젝트는 [MIT License](LICENSE)로 배포됩니다.
