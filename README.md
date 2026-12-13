# AI 비서실 웹 (ai-office-web)

피클 AI와 메타 뮤즈의 **1회 질문 · 4·6·8턴 자동 회의**를 한 화면에서 쓰는 정적 웹앱입니다.
GitHub Pages에서 그대로 동작하며, 서버는 [`ai-office-relay`](https://github.com/tomato11144-lgtm/ai-office-relay)입니다.

- 배포 주소: https://tomato11144-lgtm.github.io/ai-office-web/
- 빌드 없음: `index.html` + `app.js` + `style.css` + `config.js`

## 설정 (config.js)

```js
window.APP_CONFIG = {
  GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com",
  DEFAULT_MEETING_TURNS: 4
};
```

- `GOOGLE_CLIENT_ID` — Google Cloud Console의 OAuth 2.0 **웹** 클라이언트 ID.
  승인된 자바스크립트 원본에 `https://tomato11144-lgtm.github.io`를 등록합니다.
- `RELAY_BASE_URL` — Render에 배포한 릴레이 주소(끝에 `/` 없이).
- **비밀값 금지**: `RELAY_SHARED_KEY`, `SESSION_SECRET`, `GITHUB_TOKEN` 등은 절대 넣지 않습니다.
  이 파일은 공개 저장소·브라우저에 그대로 노출됩니다.

배포 후 설정이 비어 있으면 로그인 화면에 무엇이 빠졌는지 안내가 뜨고,
`설정 열기`에서 이 브라우저에만 임시 저장(localStorage)할 수도 있습니다.

## 기능

### 로그인 게이트
- Google Identity Services(`gsi/client`) + `POST /api/auth/google`
- 세션 토큰은 **sessionStorage에만** 저장(탭을 닫으면 사라짐)
- API가 `401`을 돌려주면 즉시 세션을 비우고 로그아웃 화면으로 전환

### 탭 1 · 비서실 지시
- 대상 선택: **메타 뮤즈** / **피클 AI**
- 1회 질문 전송 → 25초마다 답변 확인 → 화면에 답변이 뜨면 즉시 `ack`
- `↻ 지금 확인`으로 바로 확인 가능

### 탭 2 · 에이전트 채팅방
- 28초마다 `GET /api/agent-chat/feed` 동기화, 말풍선 대화
- 3인 구분
  - 나 — 오른쪽 노랑 `#FEE500`
  - 피클 AI — 왼쪽 민트, 아바타 🥒
  - 메타 뮤즈 — 왼쪽 연보라, 아바타 🎼
- 1턴 머리말 `[자동 회의 n/m] 주제:`는 떼고 주제 원문만 표시
- 2턴 이후 중계 턴은 노란 말풍선 대신 가운데 한 줄 배지
  `🤝 회의 2/4 · 피클AI에게 전달 중` 으로 접어서 표시
- 입력창 위 토글 `💬 1회 질문` / `🤝 자동 회의`
  - 자동 회의 선택 시 **4턴 / 6턴 / 8턴** 알약 버튼(기본 4턴)
  - 선택값·모드·턴 수는 sessionStorage에 유지
  - 메시지마다 `회의 n/N` 배지, 상태줄에 `다음 답변을 기다려요`
- `정리` / `되돌리기` — 화면(localStorage)에서만 동작, 서버 기록은 그대로

### 반응형
- 390px 모바일 뷰포트까지 확인했고, `100dvh` + safe-area 대응

## GitHub Pages 배포

저장소 Settings → Pages → Source `Deploy from a branch` → `main` / `/ (root)`.
또는:

```bash
gh api -X POST repos/tomato11144-lgtm/ai-office-web/pages \
  -f 'source[branch]=main' -f 'source[path]=/'
```

## 로컬 확인

```bash
python3 -m http.server 8000
# http://localhost:8000
```

`config.js`에 로컬 릴레이 주소(`http://localhost:8000` 서버 포트는 별도)를 넣고,
릴레이의 `ALLOWED_ORIGINS`에 `http://localhost:8000`을 추가하세요.

## 보안 메모

- 서버 세션 토큰은 24시간 HMAC 서명 토큰이며 브라우저 sessionStorage에만 둡니다.
- 화면 렌더링은 전부 `textContent` 기반이라 대화 내용이 HTML로 실행되지 않습니다.
- 릴레이의 `ALLOWED_EMAILS` 화이트리스트로 로그인 가능한 계정을 제한합니다.
