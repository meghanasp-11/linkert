# LinkRet (Link + Alert)

LinkRet is a single-window, dark-mode link manager with smart reminders. Save any URL with an optional note and your own categories, set a quick timer, a preset, an exact date-time, or send it to a digest, then get an in-app reminder pop-up and chime when it is time to revisit it. The frontend and REST API are served together by one Spring Boot app, and a companion Chrome MV3 extension saves the current tab from anywhere.

## What it does

- **Quick Capture at `/`** — URL (http/https, up to 2048 chars), optional Short Note (up to 500 chars), category picker (`Auto (General)` plus your custom categories), and reminders: `No alert`, `2 min`, `15 min`, `1 hr`, `Tonight 8 PM`, `Tomorrow 9 AM`, `2 days`, `3 days`, `5 days`, `Digest`, a custom timer (up to 30 days), or an exact date and time. A live preview shows when you will be reminded.
- **Saved Library on the same page** — search across title, note, URL, category and domain; sort by Newest, Oldest, Reminder Soonest or Shortest; toggle Active / Done; filter by category; Open, Edit (note, category, reminder), Snooze (+1 day), Done / Restore and Delete with confirmation.
- **Standalone in-app alarm engine** — no OS or browser push permission required. While LinkRet is open it polls due links every 5 seconds, shows a floating alert card with a pulsing accent border, plays a repeating two-tone Web Audio chime every 2.5 seconds, flashes the tab title (`🔔 Reminder Due! — LinkRet`), and offers **Open Link**, **Snooze 5m** and **Dismiss**. Alerts already shown are remembered in `localStorage` per link + reminder time, and the alarm stops when the last card is dismissed. The **Test Alert** button previews the full experience.
- **Settings** — timezone (default `Asia/Kolkata`), optional digest time and digest days (e.g. `SUN`, `MON,WED,FRI`, `DAILY`).
- **PWA / share target** — installable dark app with a Web Share Target that opens `/?url=...&title=...&text=...` prefilled. Deep links `/?alert=<linkId>` highlight a saved link and trigger its alert card when due.
- **Async enrichment** — Jsoup fetches the page title, Open Graph/Twitter images and YouTube thumbnails with an SSRF guard that blocks localhost, private, link-local and internal hosts and does not follow unvalidated redirects. Optional Gemini (free tier, `GEMINI_API_KEY`) + general-purpose heuristics classify auto links into `General`, `Video`, `Article`, `Social`, `Shopping`, `Coding` or `Design` and estimate reading time. Enrichment runs asynchronously after the save transaction commits; a category you explicitly chose or typed is locked and never overwritten.
- **Digest and scheduler** — `@Scheduled` runs every 30 seconds to record due `TIME_BASED` and bundled `DIGEST` alerts without duplicate spam. It works whether or not legacy VAPID keys are configured.
- **Chrome extension** — dark popup matching the app: auto-fills the active tab URL/title, lets you add a note, pick or add categories synced with the library and local storage, set the same reminders, and choose the LinkRet URL. Saving posts to `<apiBase>/api/links`, schedules a `chrome.alarms` alarm for the returned reminder time, and the background service worker opens or focuses the LinkRet tab at `/?alert=<linkId>` when it fires.

## Tech stack (free-tier friendly)

- Java 21, Spring Boot `3.5.16` (Maven), Spring Web, Spring Data JPA, PostgreSQL JDBC driver, Lombok, H2
- Jsoup `1.24.1` for metadata/thumbnails; optional Gemini API free tier for classification
- Vanilla HTML/CSS/JS PWA served by Spring Boot from `src/main/resources/static/` (strict CSP, no inline scripts or event handlers)
- Chrome Manifest V3 extension in `extension/`

## Run locally (zero-config, H2)

Prerequisites: **JDK 21** and Maven. Newer JDKs (such as 27) can fail Lombok annotation processing with this build, so point `JAVA_HOME` at JDK 21.

```bash
mvn spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=local"
```

Or build and run the jar:

```bash
mvn clean package
java -jar target/linkret-0.1.0-SNAPSHOT.jar --spring.profiles.active=local --server.port=8080
```

Then open:

- App (capture + library): http://localhost:8080/
- Health check: http://localhost:8080/api/health -> `{"status":"ok","service":"linkret"}`
- H2 console (`local` profile only): http://localhost:8080/h2-console
  - JDBC URL: `jdbc:h2:mem:linkret`
  - User: `sa`
  - Password: *(empty)*

The `local` profile uses an in-memory H2 database with `create-drop`; data resets when the server stops. Run the tests with `mvn test`.

## Environment variables (production / Supabase)

Copy `.env.example` as a reference and configure these in your host (Render, Docker, etc.). Never commit `.env` or real secrets.

### Database (PostgreSQL — Supabase or Neon)

- `DB_URL` — JDBC URL, e.g. for Supabase's transaction pooler:
  `jdbc:postgresql://aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require&prepareThreshold=0`
  (Neon also works: `jdbc:postgresql://<host>/<db>?sslmode=require`)
- `DB_USER`
- `DB_PASSWORD`

The default profile uses PostgreSQL with `spring.jpa.hibernate.ddl-auto=${JPA_DDL_AUTO:update}` and `spring.sql.init.mode=never`. `src/main/resources/schema.sql` is a reference schema you can apply manually in the Supabase SQL editor if you prefer managing tables yourself.

### Optional enrichment

- `GEMINI_API_KEY` — Google Gemini API key (free tier). When absent or blank, LinkRet uses URL/title heuristics.
- `GEMINI_MODEL` — defaults to `gemini-2.5-flash`.
- `GEMINI_API_BASE` — optional override; leave unset in production.

### Runtime

- `PORT` — defaults to `8080` (Render sets it automatically).
- `JPA_DDL_AUTO` — defaults to `update`.
- `APP_CORS_ORIGINS` — comma-separated extra browser origins allowed to call `/api/**` (not needed for same-origin hosting; supports patterns such as `https://*.example.com`). The backend always allows `http://localhost:*`, `http://127.0.0.1:*` and `chrome-extension://*`.
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` — optional legacy Web Push settings for the backend scheduler; not required because the app's alarms are standalone and in-app. The scheduler records alerts cleanly when they are unset.

## PWA notes

- The app is one page at `/` (`index.html`, `styles.css`, `app.js`, `config.js`) with strict CSP (`script-src 'self'`, no inline scripts or handlers).
- Web Share Target in `manifest.json` points to `/?url=...&title=...&text=...`; the capture form is prefilled on load.
- `config.js` sets `window.LINKRET_API_BASE` (empty by default = same-origin API). Change it only if you host the static frontend separately from the backend.
- `sw.js` caches the app shell for offline loading and never caches `/api/**`.
- Service workers require HTTPS or `localhost`.

## Load the Chrome Extension (unpacked)

1. Start LinkRet locally (`http://localhost:8080`) or deploy it somewhere with HTTPS.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder in this repo.
4. Pin **LinkRet Quick Save** and open the popup on any tab. The URL and title of the active tab are filled automatically; add an optional note, choose a category (or add a new one), and pick a reminder (same choices as the web app), then click **Save Link**.
5. The popup's **LinkRet URL** defaults to `http://localhost:8080`. For a deployed app, enter its URL there (for example `https://your-linkret.onrender.com`). Chrome asks once for permission to reach that host; allow it and save again. The URL is stored in `chrome.storage.sync`.
6. When a saved link includes a reminder time, the popup creates a `chrome.alarms` alarm (`linkret:<linkId>`). When the alarm fires, `background.js` focuses an open LinkRet tab or opens a new active tab at `<LinkRet URL>/?alert=<linkId>`, so the in-app alert card and chime ring.

The extension requests `activeTab`, `storage` and `alarms`; host permissions cover `http://localhost/*` and `http://127.0.0.1/*`, with `https://*/*` and `http://*/*` as optional host permissions for deployed LinkRet URLs. The backend's CORS allows `chrome-extension://` origins.

## Deploy (one service hosts the frontend and backend)

The Spring Boot app serves both the UI at `/` and the REST API at `/api/**`, so you only host one service.

### Render (free Docker web service)

1. Push this repository to GitHub.
2. Create a free PostgreSQL database on Supabase or Neon and copy its JDBC details (`DB_URL`, `DB_USER`, `DB_PASSWORD`).
3. In Render choose **New -> Blueprint** and select this repo (it reads `render.yaml`), or **New -> Web Service** with **Runtime: Docker**.
4. Set `DB_URL`, `DB_USER` and `DB_PASSWORD` in the service environment. Optionally add `GEMINI_API_KEY`, `GEMINI_MODEL` and `APP_CORS_ORIGINS`. Leave `APP_CORS_ORIGINS` unset for same-origin hosting.
5. Deploy. Render sets `PORT`; the Dockerfile listens on it and health checks use `/api/health`.
6. Open `https://<your-service>.onrender.com/` and confirm `/api/health` returns `{"status":"ok","service":"linkret"}`.

Render's free web service sleeps after a period of inactivity, so the first request can take 30–60 seconds to wake. Free Render Postgres expires, so use Supabase or Neon for data that should persist.

### Docker / any host

```bash
docker build -t linkret .
docker run -p 8080:8080 \
  -e DB_URL='jdbc:postgresql://<host>:5432/postgres?sslmode=require' \
  -e DB_USER='<user>' -e DB_PASSWORD='<password>' \
  linkret
```

The app is then at `http://localhost:8080`. Put it behind HTTPS in production.

### Optional Azure App Service profile

The `azure` Spring profile stores data in an H2 file under `/home` (no external database needed) for a single-instance Java 21 App Service deployment. `scripts/deploy-azure.ps1` builds the jar and deploys it with `SPRING_PROFILES_ACTIVE=azure`; secrets are read from your shell environment and copied to App Service settings only when present. Update the script defaults (resource group, location, plan and app name) for your Azure subscription before running it. Use the PostgreSQL profile above for multi-instance or long-term production.

## API quick reference

- `GET /api/health` — `{"status":"ok","service":"linkret"}`
- `POST /api/links` — create a link (201). Body: `url` (http/https, <= 2048 chars), optional `userNote` (<= 500), `topicTag` (<= 100, default `General`), `alertPreset` (`NONE`, `TONIGHT`, `WEEKEND`, `DIGEST`, `CUSTOM`), `remindAt` (ISO-8601 instant, required for `CUSTOM`), `estDurationMins`.
- `GET /api/links/library` — active links grouped by `topicTag`, newest first. Optional `?status=DONE` returns completed links grouped.
- `GET /api/links?status=ACTIVE|DONE` — flat list by status (default `ACTIVE`).
- `GET /api/links/due` — active links whose reminder is due.
- `PATCH /api/links/{id}` — partial update: `userNote`, `topicTag`, `alertPreset`, `remindAt`, `clearReminder`.
- `PATCH /api/links/{id}/remind` — set an exact reminder instant: `{ "remindAt": "2026-12-20T15:30:00Z" }`.
- `PATCH /api/links/{id}/snooze?days=1` — snooze from now and increment the snooze count.
- `PATCH /api/links/{id}/done` — mark done.
- `PATCH /api/links/{id}/restore` — restore a done link to active.
- `DELETE /api/links/{id}` — delete a link (204).
- `GET /api/profile` / `PUT /api/profile` — digest schedule (`digestTime`, `digestDays`, `timezone`). The default timezone is `Asia/Kolkata`.

`alertPreset` details: `TONIGHT` schedules today at 8:00 PM in the profile timezone (or tomorrow if it is already past), `WEEKEND` schedules Saturday at 10:00 AM, `DIGEST` leaves `remindAt` empty so the scheduler bundles it, `NONE` clears the reminder, and `CUSTOM` requires `remindAt`.
