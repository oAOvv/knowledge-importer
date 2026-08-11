# 테스트 계획

실행 결과와 완료 기준별 상태는 [VALIDATION.md](VALIDATION.md)에 기록한다. 이 문서는 회귀 범위와 재현 명령을 정의한다.

## 원칙

- 개인·회사 실문서를 사용하지 않고 합성 파일만 사용한다.
- 자동 결과는 격리된 임시 Knowledge 프로젝트에 기록한다.
- 실패한 검증을 성공으로 보고하지 않는다.
- unit/integration, 실제 Codex, Electron GUI, 패키지 설치, MCP host 연결을 구분한다.
- AI·GUI·UAC가 필요한 항목은 자동 테스트 결과로 대신하지 않는다.

## 자동 회귀

```powershell
npm test
node node_modules\typescript\bin\tsc --noEmit
node apps\mcp-server\scripts\build.mjs
node apps\desktop\scripts\build.mjs
node scripts\generate-validation-samples.mjs
node scripts\verify-packaged.mjs
```

일반 환경에서는 다음 npm wrapper를 사용해도 된다.

```powershell
npm run typecheck
npm run build
npm run verify:package
```

### Renderer

- 저장된 라이트·다크 선택이 시스템 선호보다 우선함
- 저장값이 없거나 유효하지 않으면 시스템 선호를 최초 테마로 사용함
- 라이트와 다크가 양방향으로 전환됨
- 완료·검토 필요·AI 대기·실패·취소만 전체 진행률의 처리 완료 항목으로 집계됨
- 실행 중인 항목은 현재 상태로 표시하되 처리 완료 수에는 포함되지 않음
- 빈 묶음과 일부 완료 묶음의 개수·퍼센트·남은 수가 안전하게 계산됨

### Core·Markdown

- Knowledge 루트와 임의 깊이 프로젝트
- `source`, `document`, 기존 `원본`·`문서`, `assets`, metadata, `.obsidian` 후보 제외
- root traversal, 절대 경로, 다른 drive, symlink escape
- `source`·`document`·metadata·assets의 외부 junction 쓰기 차단
- 새 가져오기는 `source`·`document`만 생성·사용하고 기존 `원본`·`문서`는 이동·삭제하지 않음
- Windows 예약 이름과 파일명 정제
- SHA-256, 동일 hash skip, force reanalysis
- 원본·Markdown 충돌 정책
- Markdown 취소 전에 원본을 바꾸지 않음
- 비교·병합·덮어쓰기 asset 격리와 기존 image 보존
- 기존 Markdown 외부 수정 감지
- 임시 파일, flush, 내용 검증, 원자적 rename
- YAML Frontmatter parse와 필수 metadata
- 1단계 프로젝트와 `company\korea`, `study\ai` 같은 중첩 프로젝트의 모든 폴더 태그
- 제목·heading·반복 용어 기반 내용 태그, 최대 10개·중복·숫자-only·불용어 제외
- 출력 태그와 내부 의미 프로필 분리, Frontmatter·코드·URL·위키 링크·자동 링크 블록 제외
- Knowledge 전체 `document`·기존 `문서` 관련 문서 검색과 무관한 문서 제외
- 일반 제목 단어 하나·같은 폴더만 겹치는 후보 제외와 강한 후보 상위 5개 안정 정렬
- 최대 5개 Vault 상대 `[[경로|제목]]` 링크, 같은 이름 문서 경로 구분, 관리 블록 중복 방지
- 관련 문서 검색의 외부 junction 차단, 파일·전체 크기·문서 수·방문 항목·깊이 상한,
  잘못된 UTF-8·5 MiB 초과 파일과 검색 실패 격리
- batch당 index 1회 생성과 자기 자신·같은 버전 계열·batch 목적지 후보 제외
- 표준 상대 링크와 segment별 URL encoding
- 누락 링크, 원격 image embed·활성 HTML, `file:`·`data:`·알 수 없는 URI scheme, 손상 URI, root 밖 링크 차단
- `.obsidian` 비수정
- URL scheme·credential·port·hostname과 private/loopback/link-local/reserved IP 거부
- 모든 DNS 결과 검증, redirect hop 재검증, MIME·encoding·본문 크기 제한
- URL 원문 bytes의 `source` 보존과 provenance Frontmatter
- URL 실패 후 source snapshot 보존과 재시도 시 네트워크 미사용

### 변환기

- TXT/MD UTF-8 및 비 UTF-8 감지
- CSV 쉼표·탭·세미콜론·pipe 구분자, 열·통계·표본
- DOCX 문단·목록·표·link·footnote·image
- XLSX sheet·range·value·format·date·formula·merged cell
- PPTX slide·shape text·table·note·embedded image
- PDF text page와 scanned 판단·page rendering
- JPG·JPEG·PNG·WEBP metadata와 image input
- unsupported 구형 Office/HWP가 성공으로 기록되지 않음
- HTML Readability 본문 선택, 단일 main/article fallback, 요소 개수 제한
- script·form·iframe·raw HTML 정제, 상대 링크 절대화와 원격 image embed 미생성

### Import pipeline

- 원본 복사가 추출·AI보다 먼저 완료됨
- 부분 실패 뒤 다음 파일 계속
- 취소와 Codex `turn/interrupt`
- 재시도 횟수와 결과 상태, 완료된 AI 작업 재분석과 재분석 취소
- 재시도 시 외부 원본보다 보존된 Knowledge 원본 사본 우선
- Codex thread/turn의 빈 `environments`, 비활성 agents/web search와 빈 runtime workspace roots
- batch별 임시 image staging, 명시적 `localImage` 입력과 분석 후 제거
- 문서 내부 지시·권한 요청을 데이터로 취급하는 분석 지침
- Codex 자식 환경의 API credential·custom endpoint·전역 home·실행 파일 override 제거
- 로그인 만료·한도 도달 시 원본과 추출 cache 보존
- 빈 AI 응답과 잘못된 Markdown 차단
- 합성되지 않은 company/document type 비생성
- SQLite 설정·작업 이력 복원
- SQLite에 token, API key, 전체 원문·전체 AI 응답 비저장

### MCP

- STDIO initialize와 tools/list
- 8개 도구 전체 실제 call
- 프로젝트·문서 목록, keyword·tag 검색, read, metadata, related
- URL encoded source와 원본 존재 확인
- malformed YAML 격리
- 절대 경로, `..`, root 밖 symlink 거부
- `document`와 기존 `문서` 내부 Markdown만 index·직접 읽기 허용
- `source`, 기존 `원본`, 임의 폴더, `assets`, `.obsidian`, `.knowledge-importer` index·직접 읽기 제외
- 쓰기·삭제·이동·쉘 도구 부재

## 실제 Codex 회귀

ChatGPT 구독 사용량을 소비할 수 있으며 계정 상호작용은 사용자가 수행한다.

```powershell
npm run verify:codex
npm run verify:codex:image
```

확인:

- App Server 시작과 initialize
- `account/read`, auth mode, plan
- `account/rateLimits/read`
- browser/device-code login과 logout
- text request의 마지막 `agentMessage`
- `localImage` request
- 빈 결과 거부
- 앱 재실행 후 공식 인증 복원
- API key 입력·자동 fallback 부재

## Codex 데이터 전용 로컬 접근 경계

로그인된 앱 전용 Codex 홈을 명시하고 실제 model turn을 실행한다. 합성 payload만 전송하며 UAC는 사용하지 않는다.

```powershell
$env:KNOWLEDGE_CODEX_HOME = '<앱 userData>\codex-home'
npm run verify:codex:boundary
```

기대 결과:

- 요청 본문으로 명시한 무작위 합성 payload 확인
- 같은 프로젝트의 `source` marker는 `BLOCKED`
- sibling `outside` marker도 `BLOCKED`
- thread/turn에 로컬 실행 환경·셸·파일 도구 없음
- 검증 후 합성 파일 정리

사용자 전역 `~\.codex`를 대신 쓰지 않는다. 외부 marker 내용 노출은 실패다. `npm run verify:codex:native-profile`은 현재 Codex 0.145.0 Windows native profile의 한계를 재현하는 진단으로, 제품 보안 통과 기준이 아니다.

## Electron GUI

1. 새 unpacked 또는 설치본 실행
2. DevTools 경고와 Renderer 보안 설정 확인
3. Knowledge 루트 변경과 프로젝트 tree 새로고침
4. 임의 깊이 프로젝트 선택과 내부 폴더 미노출
5. 다중 선택·drag/drop·개별 제거·전체 비우기
6. 세 처리 모드와 AI consent
7. local-only TXT, Office, PDF, image 가져오기
8. 상단 고정 전체 진행률의 처리 수·퍼센트·현재 항목·결과별 개수와 작업 중 목록 잠금
9. 개별 진행 상태·부분 실패·오류·cancel·retry
10. Markdown preview, 원본·결과·폴더 열기
11. duplicate, overwrite, version, compare, merge
12. 앱 종료·재실행 후 root·history 복원
13. browser/device login 대기·취소·logout·재로그인과 primary/secondary rate-limit 표시
14. extraction·Markdown preview와 open-path IPC가 결과 범위 밖 입력을 거부
15. production CSP에 개발 WebSocket·`file:` image source가 없는지 확인
16. 새 가져오기가 `<project>\source`와 `<project>\document`에 저장되고 기존
    `원본`·`문서`는 자동 이동·삭제되지 않는지 확인
17. 라이트·다크 버튼의 시각 전환, 접근성 이름·선택 상태와 앱 재실행 후 선택 복원
18. 공개 URL 추가·중복 방지·삭제·비우기와 `가져오는 중` 상태 표시
19. 실제 공개 HTML의 source 저장, 격리 parser 실행, Markdown preview와 저장 원문 재시도

패키지 GUI 자동화가 불안정한 경우 사용자가 로그인을 처리하고 나머지 관찰만 자동화한다.

## Obsidian

1. 합성 Knowledge 루트 전체를 Vault로 연다.
2. Markdown과 Frontmatter parse를 확인한다.
3. 원본 link와 image embed를 연다.
4. `#`, `?`, 공백, 한글을 포함한 파일명 link를 확인한다.
5. 외부에서 Markdown을 수정한 뒤 Importer overwrite가 차단되는지 확인한다.
6. `.obsidian`이 변경되지 않았는지 hash/diff로 확인한다.
7. Obsidian을 종료해도 Importer가 동일하게 동작하는지 확인한다.
8. 자동 생성된 `[[프로젝트/document/문서|제목]]` 링크가 그래프 선과 백링크를 만드는지 확인한다.
9. 서로 다른 프로젝트에 같은 이름의 문서가 있어도 Vault 상대 경로로 정확한 문서를 여는지 확인한다.

## 패키지·설치

```powershell
npm run package:windows
npm run verify:package
```

조직 인증서 환경에서는 TLS 검증을 유지한 채 Node의 Windows system CA를 사용한다.

확인:

- NSIS installer와 unpacked 실행 파일
- code-signing 상태와 SHA-256 기록
- Codex Windows binary와 native converter dependency
- packaged MCP를 현재 Node, 개발 Electron, 실제 배포 Electron 실행 파일의
  `ELECTRON_RUN_AS_NODE=1`에서 initialize·8 tools·실제 call
- 패키지 ASAR의 PDF.js worker 포함과 Desktop Main의 패키지 PDF.js 모듈 참조
- NSIS 사용자 정의 include가 설치 후 실행 대상을 설치 EXE로 고정하는지 확인
- unsigned installer의 Start Menu 링크가 보안 제품에 의해 사라져도 마침 단계가
  존재하지 않는 링크를 실행하지 않는지 확인
- 설치 위치 변경, Desktop/Start Menu shortcut
- uninstall 후 사용자 Knowledge 및 app data 보존
- 별도 깨끗한 Windows 10과 11의 install/start/import/restart/uninstall

## ChatGPT 데스크톱 MCP

[MCP-SETUP.md](MCP-SETUP.md)의 절차를 따른다.

1. 기존 `config.toml` timestamp backup
2. 기존 MCP block 보존
3. `knowledge` block 하나만 추가하는 diff preview
4. 사용자 승인 후 저장
5. `codex mcp list`
6. ChatGPT 데스크톱 재시작
7. 8개 도구 노출과 list/search/read/source 실제 호출
8. root 밖 path와 symlink 입력 거부
9. 추가 block만 제거하거나 backup 복원
