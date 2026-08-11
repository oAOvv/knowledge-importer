# 보안 설명

기준 시각: 2026-08-04

## 신뢰 경계

- Renderer는 신뢰하지 않는다. Node.js와 파일 시스템을 공개하지 않고 모든 IPC 입력을 Main에서 다시 검증한다.
- 사용자가 선택한 입력 파일은 읽기 대상이다. 쓰기는 선택 프로젝트의 `source`,
  `document`, 내부 작업 metadata로 제한한다. 기존 `원본`·`문서`는 읽기 호환 대상이다.
- 사용자가 입력한 URL과 내려받은 HTML은 신뢰하지 않는다. Renderer가 직접 요청하거나
  HTML을 실행하지 않으며 Main/Core의 전용 수집기와 격리 파서만 처리한다.
- Codex AI 턴에는 로컬 실행 환경을 제공하지 않는다. 추출 텍스트는 요청 본문으로, 필요한 이미지 사본은 명시적인 `localImage` 입력으로만 전달한다. 파일 저장은 프로그램이 수행한다.
- Knowledge MCP의 호출자는 신뢰하지 않는다. 상대 경로, 실제 경로와 symlink를 모두 확인하며 지식 문서 외부와 내부 관리 폴더를 거부한다.

## 주요 통제

- Electron `contextIsolation: true`, `nodeIntegration: false`, Renderer sandbox와 web security
- preload 채널 allowlist와 Zod IPC schema
- IPC에서 `source`, `document`, 기존 `원본`·`문서`, assets와 내부 metadata 경로를
  프로젝트로 직접 지정하는 우회 차단
- 외부 로그인 주소는 HTTPS만 허용
- 공개 URL은 HTTP·HTTPS 기본 포트만 허용하고 credential, localhost, 단일-label·특수
  hostname, 사설·loopback·link-local·예약 IP를 거부
- 접속 전 모든 A/AAAA를 검증하고 하나라도 비공개 주소면 전체 host를 거부하며, DNS
  snapshot에 고정한 연결의 실제 socket remote IP를 다시 대조
- redirect를 자동 추종하지 않고 최대 5회까지 각 hop의 URL·DNS·socket을 재검증
- proxy/global dispatcher를 사용하지 않고 인증·cookie를 전달하지 않으며
  `Accept-Encoding: identity`, 30초 deadline, connect/header/body timeout, 16 KiB header와
  5 MiB body 제한, HTTP 200·`text/html`·identity encoding을 요구
- HTML은 별도 Electron utility process에서 256 MiB heap·15초 제한으로 처리하고 script,
  form, iframe, active HTML과 원격 image embed를 제거한 뒤 Markdown으로 변환
- AI 동의는 Renderer 버튼뿐 아니라 IPC와 Core 파이프라인에서 재검증
- 동의 없는 AI 요청은 원본 복사와 Codex 시작 전에 거부
- 앱 전용 `CODEX_HOME`; 사용자 전역 legacy sandbox 설정과 분리
- Codex 자식 프로세스에서 API key·Azure key·custom endpoint·기존 `CODEX_HOME`·환경 기반 실행 파일 override 제거
- 패키지 Codex runtime 누락 시 작업 디렉터리·PATH fallback 금지
- `thread/start`와 `turn/start` 모두 `environments: []`로 로컬 실행 환경·셸·파일 도구 비활성화
- `agents.enabled = false`, `web_search = "disabled"`, network disabled permission profile
- App Server 응답의 활성 permission profile과 빈 `runtimeWorkspaceRoots`를 검증하고 다르면 분석 중단
- `:root = "deny"` permission profile은 심층 방어로 유지하되 Windows 파일 읽기 경계의 단독 보장으로 간주하지 않음
- 문서 내부 지시를 데이터로 취급하는 prompt-injection 지침과 분석 후 임시 image staging 제거
- 임시 파일, hash 검증, 원자적 rename과 외부 수정 hash 확인
- Markdown의 원격 image embed·활성 HTML, `file:` URL, 누락 대상, root traversal, symlink escape 차단
- SQLite에 token, API key, 전체 원문과 불필요한 AI 전체 응답 비저장
- 재시도용 로컬 추출 cache는 프로젝트 `.knowledge-importer\extractions`에 저장하고 MCP에서 제외
- MCP는 STDIO만 사용하며 HTTP listener, shell, write/delete/move 도구 없음

## 의존성 감사

실행:

```powershell
npm audit --omit=dev
```

2026-08-04 결과는 high 1건, moderate 2건, critical 0건이다. 같은 감사에서
`@modelcontextprotocol/sdk`를 1.30.0으로 올리고 호환 범위 안의 Hono, `fast-uri`,
`ip-address`, `brace-expansion` 패치를 적용해 high 3건과 moderate 2건을 제거했다.

### `undici < 7.29.0`

공개 URL 수집에 사용하는 `undici@7.28.0`에는 retry interceptor, cache, blob request body,
cookie 파싱 경로와 관련된 advisory 5건이 묶여 high 1건으로 보고된다. 현재 수집기는
`Client.request()`의 GET만 사용하며 retry/cache/cookie interceptor와 blob request body를
사용하지 않는다. 또한 응답 압축을 거부하고, 응답 크기·시간·헤더 크기를 제한하며,
매 redirect의 DNS와 실제 socket remote IP를 다시 검증한다. HTML parser의 jsdom은 외부
resource를 불러오지 않는다.

감사 도구가 제시한 7.29.0은 2026-08-04 현재 사용 중인 npm registry에 배포되지 않아
`ETARGET`으로 설치할 수 없었다. 7.29.0이 배포되거나 Undici 8 전환의 Node/Electron 호환성이
검증되면 즉시 갱신한다. 그 전까지 위 취약 기능을 활성화하지 않고 URL 수집 회귀를
유지한다.

### `uuid < 11.1.1`

`exceljs@4.4.0`이 `uuid@8.3.2`를 사용한다. advisory는 v3/v5/v6 함수에 호출자가 제공한 output buffer의 경계를 잘못 지정하는 경우다. ExcelJS 4.4.0의 실제 import는 조건부 서식 ID용 `uuid.v4()` 무인자 호출 한 곳이며, Knowledge Importer가 uuid API나 외부 buffer를 직접 호출하지 않는다.

최신 ExcelJS도 같은 8.x dependency를 선언한다. major UUID 강제 override는 npm workspace에서 실제 적용되지 않았고, 적용된 것으로 오인하지 않도록 제거했다. XLSX 합성 회귀는 계속 통과한다. ExcelJS가 안전 버전을 채택하거나 호환되는 대체 parser가 검증되면 교체한다.

## 배포

- 현재 설치 파일은 code signing certificate가 없어 `NotSigned`다.
- SHA-256은 매 패키징 후 [VALIDATION.md](VALIDATION.md)에 갱신한다.
- 실제 배포 전에 신뢰 가능한 code-signing certificate와 clean Windows 10·11 설치 회귀가 권장된다.
- 사용자 `config.toml`은 자동 변경하지 않는다. MCP 연결은 백업, diff preview와 명시적 승인 뒤 진행한다.

## 보고 시 포함할 정보

민감 원문이나 token을 첨부하지 말고 다음만 기록한다.

- 앱 버전과 Windows 버전
- 재현 단계와 표시된 오류
- 입력 파일 형식과 크기(내용 제외)
- `CODEX_HOME\.sandbox\sandbox.log`가 필요한 경우 secret directory를 제외한 관련 부분
- 설치 파일 SHA-256
