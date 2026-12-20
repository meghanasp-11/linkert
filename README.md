# LinkRet (Link + Alert)

LinkRet is a cross-platform link-saving and smart-alert app for YouTube, Instagram, and the open web. It replaces passive bookmarks with low-noise, context-aware nudges.

## What it does (MVP)
- Save links fast (PWA + Chrome Extension)
- Auto-detect platform (YouTube / Instagram / Web)
- Compute reminder time from presets (TONIGHT, WEEKEND, DIGEST)
- Async enrichment (Jsoup metadata + Gemini classification with safe heuristics fallback)
- Smart alerts: time-based reminders + bundled digest notifications (no per-link nagging)
- Mobile-first PWA with mood picker, triage actions, and library grouped by topic

## Tech stack (free-tier friendly)
- Java 21, Spring Boot 3.5.16 (Maven)
- PostgreSQL (Supabase) via env vars; H2 for zero-config local dev
- Jsoup + Gemini API (free tier) for enrichment
- Vanilla HTML/CSS/JS PWA served by Spring Boot (src/main/resources/static)
- Chrome Extension (Manifest V3) in extension/

## Run locally (zero-config, H2)
Prereqs: Java 21 + Maven.

`ash
mvn spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=local"
`

Then open:
- App: http://localhost:8080
- Health: http://localhost:8080/api/health
- H2 console (local profile): http://localhost:8080/h2-console
  - JDBC URL: jdbc:h2:mem:linkret
  - User: sa
  - Password: *(empty)*

## Environment variables (production / Supabase)
Copy .env.example as a reference and set these in your host (Render/Koyeb/etc.):

### Database (Supabase PostgreSQL)
- DB_URL — JDBC URL (e.g. jdbc:postgresql://<host>:5432/postgres?sslmode=require)
- DB_USER
- DB_PASSWORD

### Enrichment (Gemini)
- GEMINI_API_KEY — Google Gemini API key (free tier). If missing/blank, LinkRet falls back to URL/title heuristics.

### Web Push (VAPID)
- VAPID_PUBLIC_KEY
- VAPID_PRIVATE_KEY

If VAPID keys/subscription are not configured, the backend logs push payloads to the console (safe for local testing).

### Optional
- PORT (default 8080)
- JPA_DDL_AUTO (default update)

## PWA notes
- The PWA is served from the Spring Boot app root (/).
- Share Target is configured in manifest.json (/?url=...&title=...) so Android can share to LinkRet.
- Use **Settings -> Enable Alerts** in the app to register the service worker and save a push subscription (POST /api/profile/push-subscription).

## Load the Chrome Extension (unpacked)
1. Start LinkRet locally (http://localhost:8080).
2. Open chrome://extensions.
3. Enable **Developer mode** (top-right).
4. Click **Load unpacked**.
5. Select the extension/ folder from this repo.
6. Pin "LinkRet Quick Save" and click it on any tab to save the current URL with a note + reminder preset.

The extension defaults to http://localhost:8080 and lets you change the API base in the popup.

## Deploy free via Docker (Render / Koyeb)
This repo includes a multi-stage Dockerfile (Maven build + JRE runtime).

### Render (Docker)
1. Push this repo to GitHub.
2. In Render, create a **New Web Service** from the repo.
3. Choose **Docker** as the runtime.
4. Set environment variables (DB_URL, DB_USER, DB_PASSWORD, GEMINI_API_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY).
5. Deploy. Render sets PORT automatically.

### Koyeb (Docker)
1. Push this repo to GitHub.
2. Create a new Koyeb **Web Service** from the repo.
3. Select **Dockerfile** builder.
4. Add the same environment variables.
5. Deploy (Koyeb provides PORT; the app listens on it).

## API quick reference
- POST /api/links — save a link
- GET /api/links/due — due/overdue active links
- GET /api/links/mood?maxMins=10 — active links by time budget
- GET /api/links/library — non-archived links grouped by topic
- PATCH /api/links/{id}/snooze?days=2 — snooze
- PATCH /api/links/{id}/done — mark done
- DELETE /api/links/{id} — delete
- GET/PUT /api/profile — digest settings
- POST /api/profile/push-subscription — save push subscription
- GET /api/health — health check

## Local dev tip
When testing without Supabase credentials, always use the local profile:

`ash
mvn spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=local"
`
