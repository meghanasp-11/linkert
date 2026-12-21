# LinkRet (Link + Alert)

LinkRet is a cross-platform link-saving and smart-alert app for YouTube, Instagram, and the open web. It replaces the digital graveyard of forgotten bookmarks with an active library that knows when to nudge you — and when to stay quiet.

## What it does

- **Frictionless capture** — paste a URL in the PWA, share to it from your phone's share sheet (Web Share Target), or save the current tab with the companion Chrome extension.
- **Async enrichment** — Jsoup fetches the title, description and Open Graph thumbnail; Gemini (free tier) classifies `topic_tag` and `est_duration_mins`, with safe heuristics when Gemini is not configured. Enrichment runs after the save transaction commits and writes only enrichment fields, so a quick "Done"/"Delete" is never overwritten.
- **Smart reminders** — quick timers (30 min, 1 hr, 2 hr, custom), Tomorrow 9 AM, Tonight 8 PM, This weekend, exact date & time, or Digest bundling.
- **Digest bundling** — links marked **Digest** wait and arrive together in one scheduled notification on the days/time configured in Settings (e.g. `SUN`, `MON,WED,FRI`, `DAILY`), each link included once.
- **Low-noise alerts** — in-app reminder cards with a gentle chime and title flash; snooze 5 minutes from the card or 1 day from the library; snoozed/rescheduled reminders fire again and already-seen reminders are not repeated.
- **Library tools** — category filters and custom categories, instant search, sorting (newest, oldest, shortest, longest, reminder soonest), time-budget/mood filter, inline Edit modal, Done, Delete.
- **Installable PWA** — generated app icons, web app manifest with shortcuts and share target, service worker offline app shell, Web Push subscription, and in-app install prompt.
- **Security hygiene** — strict Content-Security-Policy and baseline security headers on the static app, SSRF-safe enrichment fetches, safe thumbnail URL validation, validated inputs, and zero hardcoded secrets.

## Tech stack (free-tier friendly)

- Java 21, Spring Boot 3.5.16 (Maven)
- PostgreSQL (Supabase) via env vars for production; H2 in-memory database for zero-config local dev (`local` profile)
- Jsoup + Gemini API (free tier) for enrichment
- Vanilla HTML/CSS/JS PWA served by Spring Boot from `src/main/resources/static/`
- Chrome Extension (Manifest V3) in `extension/`

## Run locally (zero-config, H2)

Prerequisites: **JDK 21** and Maven. (Newer JDKs such as 27 can fail Lombok annotation processing with this build.)

```bash
export JAVA_HOME=/path/to/jdk-21
mvn spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=local"
```

Or build and run the jar:

```bash
mvn -DskipTests package
java -jar target/linkret-0.1.0-SNAPSHOT.jar --spring.profiles.active=local --server.port=8080
```

Then open:

- App: http://localhost:8080
- Health: http://localhost:8080/api/health
- H2 console (local profile only): http://localhost:8080/h2-console
  - JDBC URL: `jdbc:h2:mem:linkret`
  - User: `sa`
  - Password: *(empty)*

## Environment variables (production / Supabase)

Copy `.env.example` as a reference and set these in your host (Render/Koyeb/etc.):

### Database (Supabase PostgreSQL)

- `DB_URL` — JDBC URL (e.g. `jdbc:postgresql://<host>:5432/postgres?sslmode=require`)
- `DB_USER`
- `DB_PASSWORD`

### Enrichment (Gemini)

- `GEMINI_API_KEY` — Google Gemini API key (free tier). If missing/blank, LinkRet falls back to URL/title heuristics.
- `GEMINI_MODEL` — optional, defaults to `gemini-2.5-flash`.

### Web Push (VAPID)

- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`

If VAPID keys are not configured, the server still runs and the PWA shows a clear status message; in-app alerts work while LinkRet is open. When keys are configured, the backend sends Web Push and logs push payloads to the console if a subscription is missing.

### Optional

- `PORT` (default `8080`)
- `JPA_DDL_AUTO` (default `update`)

## PWA notes

- The PWA is served from the Spring Boot app root (`/`) with a strict CSP-compatible vanilla frontend (no inline scripts or event handlers).
- **Settings → Enable alerts on this device** requests notification permission and saves the push subscription via `POST /api/profile/push-subscription`. The endpoint `/api/profile/push-config` reports whether VAPID keys are configured.
- **Share Target** is configured in `manifest.json` (`/?url=...&title=...&text=...`). Sharing a link to LinkRet opens the save dialog prefilled.
- Manifest shortcuts: `/?action=new` opens the save dialog, `/?action=settings` opens Settings, and `/#library` jumps to your saved links.
- Service worker (`/sw.js`) precaches the app shell for offline use, uses network-first navigation and stale-while-revalidate for static assets, and handles Web Push, notification clicks and subscription rotation.
- Requires HTTPS (or `localhost`) for service workers, install prompts and Web Push.

## Load the Chrome Extension (unpacked)

1. Start LinkRet locally (default `http://localhost:8080`).
2. Open `chrome://extensions`.
3. Enable **Developer mode** (top-right).
4. Click **Load unpacked** and select the `extension/` folder from this repo.
5. Pin **LinkRet Quick Save** and click its icon on any tab to save the current URL with a note, category and reminder preset (including Digest).

The extension defaults to `http://localhost:8080` and lets you change the API base in the popup. It is capture-only: reminders and digests are scheduled and delivered by the LinkRet backend (in-app + Web Push), avoiding duplicate notifications. Host permissions are limited to localhost/127.0.0.1; for a hosted instance, the backend's CORS configuration allows `chrome-extension://` origins.

## Deploy free via Docker (Render / Koyeb)

This repo includes a multi-stage Dockerfile (Maven build + JRE runtime).

### Render (Docker)

1. Push this repo to GitHub.
2. In Render, create a **New Web Service** from the repo.
3. Choose **Docker** as the runtime.
4. Set environment variables (`DB_URL`, `DB_USER`, `DB_PASSWORD`, `GEMINI_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, optional `GEMINI_MODEL`).
5. Deploy. Render sets `PORT` automatically.

### Koyeb (Docker)

1. Push this repo to GitHub.
2. Create a new Koyeb **Web Service** from the repo.
3. Select the `Dockerfile` builder.
4. Add the same environment variables.
5. Deploy (Koyeb provides `PORT`; the app listens on it).

## API quick reference

- `POST /api/links` — save a link (`url`, optional `userNote`, `topicTag`, `alertPreset`, `remindAt`, `estDurationMins`)
- `GET /api/links/library` — active links grouped by topic (Done links are excluded)
- `GET /api/links/due` — due/overdue active links
- `GET /api/links/mood?maxMins=10` — active links within a time budget
- `PATCH /api/links/{id}` — partially update a link (`userNote`, `topicTag`, `alertPreset`, `remindAt`, `clearReminder`)
- `PATCH /api/links/{id}/remind` — reschedule reminder to an exact ISO-8601 instant (`{ "remindAt": "..." }`)
- `PATCH /api/links/{id}/snooze?days=2` — snooze from now
- `PATCH /api/links/{id}/done` — mark done (removes from active library)
- `DELETE /api/links/{id}` — delete a link
- `GET /api/profile` / `PUT /api/profile` — digest schedule (`digestTime`, `digestDays`, `timezone`)
- `GET /api/profile/push-config` — whether VAPID push is configured and the public key
- `POST /api/profile/push-subscription` — save a browser push subscription
- `GET /api/health` — health check

Reminder presets accepted by `POST /api/links` and `PATCH /api/links/{id}`: `NONE`, `TONIGHT`, `WEEKEND`, `DIGEST`, `CUSTOM` (requires `remindAt`).

## Local dev tip

When testing without Supabase credentials, always use the `local` profile:

```bash
mvn spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=local"
```
