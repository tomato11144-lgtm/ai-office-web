/*
 * AI 비서실 웹앱 공개 설정
 * ------------------------------------------------------------
 * 여기에는 브라우저에 노출되어도 되는 공개값만 넣습니다.
 *   GOOGLE_CLIENT_ID : Google Cloud Console의 OAuth 2.0 웹 클라이언트 ID
 *   RELAY_BASE_URL   : 릴레이 서버(FastAPI) 주소
 *
 * 절대 넣지 말 것: RELAY_SHARED_KEY, SESSION_SECRET, GITHUB_TOKEN 등 비밀값.
 * 비밀값은 Render 대시보드의 환경변수에만 둡니다.
 */
window.APP_CONFIG = {
  GOOGLE_CLIENT_ID: "248225100785-dp00m5reipli307q03ifki8q1qt82dg8.apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay-lz8w.onrender.com",
  DEFAULT_MEETING_TURNS: 4
};
