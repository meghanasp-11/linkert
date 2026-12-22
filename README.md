# LinkRet.java (Link + Alert)

> Full architecture, API, data-model and implementation reference: [PROJECT_DESCRIPTION.md](PROJECT_DESCRIPTION.md)

LinkRet.java is a Java developer's reading library with smart reminders. It saves the Java docs, Spring Boot guides, JVM deep dives, conference talks and repos you mean to read — then nudges you when you actually have time. Built with Java 21 + Spring Boot from the API to the scheduler.

## Pages

- **`/` — Landing page** — what LinkRet is and how it works, with an interactive Java code lab (`Hello.java`, `Threads.java`, `Api.java`), Java illustrations, live library stats, digest summary and a preview alert.
- **`/save` — Save page** — dedicated capture form: URL + note, Java topic chips or a new custom topic, reminder presets / custom timer / exact date-time, starter Java links and a live shelf summary. Also the Web Share Target destination.
- **`/library` — Saved library** — search, filter by Java topic or reading time, sort, open, edit, snooze, mark done and delete saved links, plus digest/notification settings (`/library?action=settings`).

## What it does

- **Frictionless capture** — paste a URL on `/save`, share to it from your phone's share sheet (Web Share Target → `/save`), or save the current tab with the companion Chrome extension.
- **Async enrichment** — Jsoup fetches the title, description and Open Graph thumbnail; Gemini (free tier) classifies `topic_tag` (Core Java, Spring Boot, JVM Internals, Concurrency, Java 21, Testing, Build Tools, General) and `est_duration_mins`, with Java-aware heuristics when Gemini is not configured. Enrichment runs after the save transaction commits and writes only enrichment fields, so a quick "Done"/"Delete" is never overwritten.
- **Smart reminders** — quick timers (30 min, 1 hr, 2 hr, custom), Tomorrow 9 AM, Tonight 8 PM, This weekend, exact date & time, or Digest bundling.
- **Digest bundling** — links marked **Digest** wait and arrive together in one scheduled notification on the days/time configured in Settings (e.g. `SUN`, `MON,WED,FRI`, `DAILY`), each link included once.
- **Low-noise alerts** — in-app reminder cards with a gentle chime and title flash; snooze 5 minutes from the card or 1 day from the library; snoozed/rescheduled reminders fire again and already-seen reminders are not repeated.
- **Library tools** — Java topic filters and custom topics, instant search, sorting (newest, oldest, shortest, longest, reminder soonest), time-budget filter, inline Edit modal, Done, Delete.
- **Installable PWA** — generated app icons, web app manifest with shortcuts and share target, service worker offline app shell for `/`, `/save` and `/library`, Web Push subscription, and in-app install prompt.
- **Security hygiene** — strict Content-Security-Policy and baseline security headers on the static app, SSRF-safe enrichment fetches, safe thumbnail URL validation, validated inputs, and zero hardcoded secrets.

## Tech stack (free-tier friendly)

- Java 21, Spring Boot 3.5.16 (Maven)
- PostgreSQL (Supabase/Neon) via env vars for production; H2 in-memory database for zero-config local dev (`local` profile); H2 file storage for the single-instance Azure App Service free-tier `azure` profile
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

Copy `.env.example` as a reference and set these in your host (Render/Azure/Docker):

### Database (Supabase PostgreSQL)

- `DB_URL` — JDBC URL (e.g. `jdbc:postgresql://aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require&prepareThreshold=0` for Supabase pooler, or `jdbc:postgresql://<host>/<db>?sslmode=require` for Neon)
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
- `APP_CORS_ORIGINS` — comma-separated extra browser origins allowed to call `/api/**` (only needed when the frontend is hosted on a different domain than the backend, e.g. `https://linkret.vercel.app`). Wildcard patterns like `https://*.vercel.app` are supported. Not needed for same-origin hosting.

## PWA notes

- The PWA is served from the Spring Boot app root (`/`) with a strict CSP-compatible vanilla frontend (no inline scripts or event handlers).
- **Settings → Enable alerts on this device** requests notification permission and saves the push subscription via `POST /api/profile/push-subscription`. The endpoint `/api/profile/push-config` reports whether VAPID keys are configured.
- **Share Target** is configured in `manifest.json` (`/save?url=...&title=...&text=...`). Sharing a link to LinkRet opens the Save page prefilled.
- Manifest shortcuts: `/save` opens the Save page, `/library` opens the saved library, and `/library?action=settings` opens Settings.
- Legacy `?action=new` and `?action=settings` links still work: they route to `/save` and `/library?action=settings`.
- `config.js` sets `window.LINKRET_API_BASE` (empty by default = same-origin backend). Change it only when hosting the frontend separately from the backend.
- Service worker (`/sw.js`) precaches the app shell for offline use, uses network-first navigation and stale-while-revalidate for static assets, and handles Web Push, notification clicks and subscription rotation.
- Requires HTTPS (or `localhost`) for service workers, install prompts and Web Push.

## Load the Chrome Extension (unpacked)

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the `extension/` folder from this repo.
4. Pin **LinkRet.java Quick Save** and click its icon on any tab to save the current URL with a note, Java topic and reminder preset (including Digest). **Open library** opens `/library` (or the just-saved link via `/library?link=...`).

The extension defaults to the hosted app at `https://linkret-java.azurewebsites.net`, so it works without a local server. For local development, start LinkRet locally (default `http://localhost:8080`) and change **LinkRet API base** in the popup. It is capture-only: reminders and digests are scheduled and delivered by the LinkRet backend (in-app + Web Push), avoiding duplicate notifications. Host permissions include the hosted app and `localhost`/`127.0.0.1`; for any other API base Chrome asks for permission on first save. The backend's CORS configuration allows `chrome-extension://` origins.

## Deploy (one service hosts both frontend and backend)

**Current hosted instance:** [https://linkret-java.azurewebsites.net](https://linkret-java.azurewebsites.net) —
free Azure App Service **F1** (Linux, Java 21), HTTPS-only, persistent H2 storage at
`/home/linkret.mv.db`, and Web Push VAPID keys configured. The PWA and `/api/**` are served
from this single HTTPS origin; the Chrome extension defaults to it.

The backend is the Spring Boot app in `src/main/java`. It serves **both**:

- the PWA frontend from `src/main/resources/static/` at `/`, `/save` and `/library`
- the REST API at `/api/**`

So you host **one web service** (the Docker image / jar), not a separate backend.
Deploying only the `static/` folder to Vercel / Netlify / GitHub Pages gives you a
frontend with no API — that is why the app appears "frontend only". Use one of the
options below, or follow "Hosting the frontend separately" at the end.

### What you need to host

| Thing | Required? | Free option |
| --- | --- | --- |
| Web service (Spring Boot jar/Docker — UI + API) | **Yes** | Render free Web Service, Azure App Service F1 (with the `azure` profile), any Docker host / VPS |
| PostgreSQL database | Production default | Supabase free Postgres or Neon free Postgres (Azure `azure` profile needs no external DB) |
| `GEMINI_API_KEY` | Optional | Google AI Studio free tier (heuristics used when absent) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Optional | Any standard VAPID / P-256 Web Push key generator (in-app alerts work without them) |

You do **not** need to host the frontend separately — it is packaged inside the jar.

### Render (recommended, free)

1. Push this repo to GitHub.
2. Create a free PostgreSQL database (Supabase or Neon) and copy its JDBC details:
   - **Supabase:** use the connection pooler host, e.g.
     `DB_URL=jdbc:postgresql://aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require&prepareThreshold=0`,
     `DB_USER=postgres.<project-ref>`, `DB_PASSWORD=<db-password>`.
   - **Neon:** copy the connection string and prefix it with `jdbc:`, e.g.
     `DB_URL=jdbc:postgresql://<host>/<db>?sslmode=require`, `DB_USER=<user>`, `DB_PASSWORD=<password>`.
3. In Render, create **New → Blueprint** and pick this repo (it reads `render.yaml`), or
   **New → Web Service** → pick this repo → **Runtime: Docker**.
4. Fill in `DB_URL`, `DB_USER`, `DB_PASSWORD`. Optionally add `GEMINI_API_KEY`,
   `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`. Leave `APP_CORS_ORIGINS` unset for same-origin hosting.
5. Deploy. Render sets `PORT` automatically (the Dockerfile listens on it).
6. Open `https://<your-service>.onrender.com/` — that single URL is both the app and the API.
   Check `https://<your-service>.onrender.com/api/health` returns `{"status":"ok","service":"linkret"}`.

Render free notes: the service sleeps after ~15 minutes without traffic and wakes on the next
request (first load can take 30–60 s). Render's own free Postgres expires after 30 days, so use
Supabase/Neon for data that should persist.

### Azure App Service (free F1 tier, no external database account)

For an all-in-one online deployment using an Azure free-tier subscription (for example Azure for
Students), LinkRet can run as a Java 21 jar on App Service **F1 (LinuxFree)** with the `azure`
profile. That profile stores data in an H2 file on App Service persistent storage
(`/home/linkret.mv.db`), so no separate database account is required. It is single-instance; use
the default PostgreSQL profile (Render/Docker) for multi-instance or long-term production.

1. Sign in with `az login`.
2. Optionally set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL` or
   `APP_CORS_ORIGINS` in your shell; the deploy script copies those values into App Service
   settings when present (secrets are never stored in the repo).
3. From the repo root, run:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\deploy-azure.ps1 -ResourceGroup linkret-rg -AppName linkret-java -Location uaenorth
   ```

   The script builds the jar, creates/updates the Linux F1 plan and Java 21 web app, sets
   `SPRING_PROFILES_ACTIVE=azure`, enforces HTTPS, deploys the jar and prints the URL. Some
   student subscriptions restrict regions via Azure Policy; `uaenorth` is used by default, change
   `-Location` to another allowed region if needed.
4. Open `https://<app-name>.azurewebsites.net` and check `/api/health`. Tables are created/updated
   automatically (`ddl-auto=update`), data persists in `/home/linkret.mv.db` across restarts and
   redeploys, and configured VAPID keys make `/api/profile/push-config` report
   `configured: true`.

Azure free tier notes: F1 has no Always On; the app unloads after idle and wakes on the next
request (first load can take 15–60 s). It is limited to ~60 CPU minutes/day and one instance, so
scheduled reminders/digests fire only while the app is awake. For around-the-clock delivery use
Render with an uptime ping or an always-on host.

### Any Docker host / VPS

```bash
docker build -t linkret .
docker run -p 8080:8080 \
  -e DB_URL='jdbc:postgresql://<host>:5432/postgres?sslmode=require' \
  -e DB_USER='<user>' -e DB_PASSWORD='<password>' \
  linkret
```

The app is then at `http://localhost:8080`. Put it behind HTTPS (required for PWA install and Web Push).

### Hosting the frontend separately (Vercel / Netlify / GitHub Pages) — optional

If you still want the static UI on a separate host, wire it to the backend:

1. Deploy the backend (above) and note its HTTPS URL.
2. Edit `src/main/resources/static/config.js` before deploying the static site:
   ```js
   window.LINKRET_API_BASE = 'https://your-backend.onrender.com';
   ```
3. Deploy the contents of `src/main/resources/static/` to your static host (HTTPS is required for the service worker and Web Push).
4. Set `APP_CORS_ORIGINS=https://your-frontend.vercel.app` on the backend (comma-separated for multiple origins; patterns like `https://*.vercel.app` work) and redeploy/restart it.

If the static frontend cannot reach the backend (missing `LINKRET_API_BASE`, backend asleep, or origin not allowed by CORS), the library shows a clear connection error instead of silently appearing empty.

### Troubleshooting: "Could not load your library: Cannot reach the LinkRet backend"

That message means the browser loaded the frontend but its API call to `/api/...` failed:

- **Static-only deployment:** if you deployed only `src/main/resources/static/` to
  Vercel/Netlify/GitHub Pages, there is no backend at that origin. Deploy the Spring Boot
  jar/Docker service too (Render or Azure) and use that single URL for both UI and API — or set
  `window.LINKRET_API_BASE` in `src/main/resources/static/config.js` to the backend URL and add
  the frontend origin to `APP_CORS_ORIGINS` on the backend.
- **Free host asleep:** single-service free deployments can pause when idle; wait 15–60 s and
  refresh so the first request wakes the backend.
- **Local:** make sure the java process is running (`http://localhost:8080/api/health`) and open
  `http://localhost:8080/library` rather than opening `library.html` directly from disk.

## API quick reference

- `POST /api/links` — save a link (`url`, optional `userNote`, `topicTag`, `alertPreset`, `remindAt`, `estDurationMins`)
- `GET /api/links/library` — active links grouped by Java topic (Done links are excluded)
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
