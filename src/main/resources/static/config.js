// Runtime configuration (public, no secrets).
//
// Recommended: leave empty and host the Spring Boot backend + this frontend as ONE
// service (Docker / Render / any host). The UI then calls /api on the same origin.
//
// If you host this static frontend separately (Vercel, Netlify, GitHub Pages, ...),
// set the public URL of your LinkRet backend here (no trailing slash), e.g.
//   window.LINKRET_API_BASE = 'https://your-linkret.onrender.com';
// and also add this frontend's origin to APP_CORS_ORIGINS on the backend.
window.LINKRET_API_BASE = '';
