# 알려진 제한사항

기준 시각: 2026-08-04

## 배포와 운영체제

- NSIS 설치 파일은 생성됐지만 코드 서명이 없다. Windows SmartScreen 또는 게시자 경고가 나타날 수 있다.
- 현재 검증 PC에서는 Avast CyberCapture 허용 후에도 unsigned installer가 만든 Start Menu
  링크와 Windows 앱 제거 등록이 제거됐다. 설치 중에는 Desktop 바로가기와 설치 폴더의
  uninstaller가 유지됐고, 해당 uninstaller를 통한 실제 제거와 사용자 Knowledge·app data
  보존은 통과했다. 보안 제품이 Start Menu 링크를 제거해도 마침 단계는 설치 EXE를 직접
  실행하도록 보강했으며, 해당 실행도 실제 재설치에서 통과했다. Start Menu와 앱 제거
  등록은 Avast가 개입하지 않는 깨끗한 Windows 환경에서 추가 검증이 필요하다.
  이 검증은 2026-07-29 사용자 결정으로 현재 목표 범위에서는 제외했으며, 이후 배포 전
  별도 PC 또는 VM에서 확인해야 한다.
- 현재 릴리스 artifact는 Windows x64용이다. Windows on ARM의 x64 에뮬레이션 설치·실행은 별도로 검증하지 않았다.
- 현재 개발 PC에서 package 구조를 검증했으며, 별도의 깨끗한 Windows 10·11 VM 설치는
  수행하지 않았다. 이 항목은 현재 목표에서 사용자 결정으로 제외됐다.
- Codex 0.145.0의 Windows native permission profile만으로는 일반 `Users`가 읽을 수 있는 경로의 외부 읽기가 차단되지 않는 것을 실제 경계 시험에서 확인했다. 제품은 이 ACL 경계를 사용하지 않고 AI thread/turn의 로컬 실행 환경 자체를 비활성화한다.
- AI 턴에는 셸·로컬 파일 도구·web search·sub-agent가 없다. 따라서 분석 기능은 앱이 요청 본문으로 전달한 추출 데이터와 명시적인 `localImage` 입력에 한정되며, AI 분석을 위한 UAC는 필요하지 않다.
- production 의존성 감사에는 현재 moderate 4건이 남아 있다. 실제 설치 경로에서의 도달 가능성과 강제 major override를 적용하지 않은 이유는 [SECURITY.md](SECURITY.md)에 기록했다. high/critical 항목은 없다.

## ChatGPT와 Codex

- API 키나 Responses API 직접 과금 경로는 구현하지 않았다. ChatGPT 계정에 Codex 사용 권한이 필요하다.
- ChatGPT 구독 사용량은 무제한이 아니다. App Server가 제공하는 플랜과 rate-limit 정보만 표시하며 응답에 없는 잔여량이나 워크스페이스 이름은 추정하지 않는다.
- 로그인 만료 또는 사용 한도 도달 시 원본과 로컬 추출을 보존하고 `AI 분석 대기`로 기록한다.
- 기존 ChatGPT 세션의 앱 재시작 복원과 실제 구독 AI 호출은 통과했다. 브라우저 로그인 취소,
  로그아웃과 재로그인 수동 검증은 2026-07-29 사용자 결정으로 현재 목표에서 제외됐다.
- AI 결과에 대한 사실성 지침과 검증은 적용하지만 생성 모델의 무환각을 절대 보장할 수 없다. 중요 문서는 원본 링크와 함께 검토해야 한다.
- 회사 문서는 현재 로그인한 ChatGPT 워크스페이스의 정책에 따라 처리될 수 있다. 조직의 데이터 정책을 사용자가 확인해야 한다.
- Codex permission profile 및 App Server의 관련 API는 현재 설치 버전과 공식 문서 기준으로 동작하지만 발전 중인 기능이다. Codex 업그레이드 후 회귀 검증이 필요하다.

## 파일 형식

- URL 가져오기는 공개 `http`·`https`의 `text/html`만 지원한다. 로그인·쿠키·사용자 인증,
  SPA의 JavaScript 렌더링, 사이트 전체 crawl, sitemap, PDF·첨부 파일 다운로드는 지원하지 않는다.
- 비표준 HTTP·HTTPS 포트와 사설망·localhost·특수 hostname은 의도적으로 차단한다.
- 본문이 없거나 Readability가 식별하지 못하고 단일 `main`/`article`도 없는 페이지는 원문만
  보존하고 실패로 기록한다. 사이트별 완전한 시각 레이아웃 재현은 목표가 아니다.
- 외부 이미지는 내려받거나 Markdown image로 삽입하지 않고 일반 링크/텍스트로만 남긴다.

- `.doc`, `.xls`, `.ppt`, `.hwp`, `.hwpx`는 지원하지 않는다. 원본 복사는 가능하지만 안정적인 로컬 추출에 실패한 것으로 명확히 기록한다. 외부 무료 변환 사이트를 사용하지 않는다.
- PPTX는 OOXML에서 제목, 본문, 도형 텍스트, 표, 발표자 노트와 내장 이미지를 추출한다. PowerPoint와 동일한 전체 슬라이드 렌더링, SmartArt, 애니메이션, 겹침·좌표 관계의 완전한 재현은 제공하지 않는다.
- PDF는 텍스트와 페이지 구조를 우선 추출한다. 스캔으로 판단한 PDF는 분석용으로 앞부분 최대 10페이지를 렌더링하지만 내장 로컬 OCR 엔진은 없다. AI 모드를 쓰지 않으면 이미지 속 글자를 자동 판독하지 못할 수 있다.
- PDF의 표는 좌표 순서의 텍스트로 보존되며 복잡한 병합 셀·테두리를 완전한 Markdown 표로 재구성하지 못할 수 있다. 불확실한 표는 원본을 확인해야 한다.
- XLSX와 CSV는 큰 원본 전체를 AI에 보내지 않고 구조, 통계, 표본과 제한된 범위를 사용한다.
- 손상되었거나 암호화된 Office/PDF, OS가 읽지 못하는 잠긴 파일은 추출하지 못할 수 있다. 복사 단계가 완료된 경우 보존 경로를 오류 결과에 남긴다.

## Obsidian

- 현재 검증 PC의 표준 설치 경로에는 Obsidian이 없어 실제 Vault UI 검증을 수행하지 못했다.
- 표준 Markdown, YAML Frontmatter와 상대 링크는 자동 테스트로 검증했지만 실제 Obsidian UI에서 모든 형식의 시각 렌더링을 확인하지는 않았다.
- 일반 `https:` 클릭 링크는 허용하지만 Obsidian에서 자동 외부 요청을 만들 수 있는 원격 image embed와 실행 가능한 raw HTML은 저장 전에 거부한다. 로컬 HTML media 경로는 프로젝트 내부 실제 파일일 때만 허용한다.
- 1차 버전은 표준 상대 링크만 생성하며 Obsidian Wiki Link 출력 옵션은 없다.
- 프로그램은 `.obsidian`을 수정하지 않는다. Vault 플러그인별 커스텀 Frontmatter 규칙이나 테마 렌더링은 보장하지 않는다.

## MCP

- MCP 검색은 로컬 Markdown의 어휘 기반 검색이다. 임베딩 또는 의미 벡터 검색은 제공하지 않는다.
- 초기 버전은 의도적으로 읽기 전용이다. 새 문서 생성, 수정, 태그 변경, 삭제, 이동은 없다.
- `read_note`는 매우 큰 파일로 인한 과도한 응답을 막기 위해 크기 제한을 적용한다.
- ChatGPT/Codex 데스크톱 앱을 재시작한 뒤 현재 대화에서 실제 사용자 설정의 Knowledge
  MCP 목록·검색·읽기·원본 존재 확인 호출을 통과했다. 자동 STDIO 테스트와 패키지 bundle의
  일반 Node·개발 Electron 43.2.0·실제 배포 Electron 실행 파일 Node 모드 검증도 통과했다.
- MCP 설정을 앱이 자동 병합하지 않는다. 기존 설정 보존을 위해 [MCP-SETUP.md](MCP-SETUP.md)의 백업·미리보기·승인 절차를 사용한다.
