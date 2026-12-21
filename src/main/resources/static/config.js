// LinkRet runtime configuration (public, no secrets).
//
// Leave empty when the Spring Boot backend serves this PWA (same origin) -
// that is the recommended setup: one service hosts both the UI and /api.
//
// If you host this static frontend separately (Vercel, Netlify, GitHub Pages, ...),
// set the public URL of your LinkRet backend here (no trailing slash), for example:
//   window.LINKRET_API_BASE = 'https://linkret-api.onrender.com';
// and allow this frontend's origin on the backend via APP_CORS_ORIGINS.
window.LINKRET_API_BASE = '';
