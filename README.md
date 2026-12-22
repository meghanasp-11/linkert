# LinkRet

> **Save it. Get reminded.**  
> A fast, dark-mode, single-window personal link manager with built-in pop-up reminders, a repeating chime, and a companion Chrome Manifest V3 extension.

LinkRet is a **general-purpose** read-later and reminder app—save articles, videos, docs, shopping links, social posts, or anything else into your own custom categories, set a flexible timer or date, and get alerted inside LinkRet without fighting OS notification permissions or third-party push services.

*(Java 21 and Spring Boot power the backend server; the app itself works for any kind of link.)*

---

## Features

### Quick Capture & Custom Categories
- Single-window workspace served at `/` — save, search, filter, and manage links in one place.
- Validates `http`/`https` URLs (up to 2,048 chars) and optional short notes (up to 500 chars).
- **Custom categories:** defaults to `Auto (General)` plus any categories you create inline (`+ New Category`). Saved in `localStorage` (`linkret.categories.v1`) and merged with backend categories.
- **Category locking:** choosing or creating an explicit category sets `topicLocked = true` so background enrichment never overwrites it.
- **Flexible reminders:** quick presets (`No alert`, `2 min`, `15 min`, `1 hr`, `Tonight 8 PM`, `Tomorrow 9 AM`, `2 days`, `3 days`, `5 days`, `Digest`), a custom timer (minutes, hours, or days up to 30 days), or an exact `datetime-local` picker with a live preview.

### Standalone In-App Alert System
- **Floating reminder cards (`#notifStack`)** inside the app with **Open Link**, **Snooze 5m**, and **Dismiss**.
- **Built-in Web Audio chime:** synthesized 2-tone sound repeating every 2.5 seconds while an alert card is active (no external audio files; unlocks on your first click).
- **Flashing tab title:** alternates between `🔔 Reminder Due! — LinkRet` and `LinkRet` until active alerts are cleared.
- **Test Alert** button in the header to preview the card, chime, and title flash immediately.
- Polls due links every **5 seconds** with a **60-second** silent library sync and `localStorage` deduplication (`linkret.firedAlerts.v1`, pruned after 14 days, capped at 500 entries).

### Saved Library & Settings
- Live search across title, note, URL, category, and domain.
- Sort by **Newest**, **Oldest**, **Reminder Soonest**, or **Shortest**.
- **Active / Done** toggle, category filter chips, and distinct empty states ("No links saved yet" vs. "No links match your filters" with **Clear Filters**).
- Card actions: **Open**, **Edit** (note, category, reschedule/clear reminder), **Snooze** (+1 day), **Done / Restore**, and **Delete** (with confirmation).
- **Settings modal** for timezone (default `Asia/Kolkata`), digest time, and digest days (`SUN`, `MON,WED,FRI`, `DAILY`, etc.).

### Background Enrichment & PWA
- Non-blocking save: `POST /api/links` returns `201 Created` immediately while async enrichment runs after commit.
- Scrapes page title and preview thumbnail (Open Graph / Twitter / YouTube thumbnail) with Jsoup 1.24.1, redirects disabled (`followRedirects(false)`), and an SSRF guard blocking localhost and private/internal addresses.
- Auto-classifies uncategorized (`General`) links into `General`, `Video`, `Article`, `Social`, `Shopping`, `Coding`, or `Design` using optional **Gemini** (`GEMINI_API_KEY`) or deterministic keyword heuristics.
- **PWA-ready:** installable `manifest.json`, offline app-shell caching (`sw.js`), share-target prefill (`/?url=...&title=...&text=...`), and alert deep links (`/?alert=<linkId>`).

### Companion Chrome Extension (Manifest V3)
- Dark-mode popup matching the web app, auto-filling the active tab's URL and title.
- Syncs categories with the backend and `chrome.storage.local`, and supports the same reminder presets, custom timers, and exact date/time picker.
- Configurable **LinkRet URL** stored in `chrome.storage.sync` (works with `http://localhost:8080` or your deployed HTTPS URL).
- On save with a reminder, schedules a `chrome.alarms` entry (`linkret:<linkId>`) and stores `{ linkId, apiBase }` in `chrome.storage.local`. When due, `background.js` focuses an open LinkRet tab or opens `<apiBase>/?alert=<linkId>` so LinkRet's own alert card and chime fire—even if the web tab was closed.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Backend | Java 21, Spring Boot 3.5.16, Maven |
| Persistence | Spring Data JPA / Hibernate, PostgreSQL (production), H2 (local / test / optional Azure single-instance) |
| Scraping & AI | Jsoup 1.24.1 (SSRF-guarded), optional Gemini REST API (`gemini-3.5-flash-lite` default) |
| Frontend | Vanilla HTML, CSS, JavaScript (single-page dark-mode PWA, strict CSP `script-src 'self'`) |
| Extension | Chrome Manifest V3 (`activeTab`, `storage`, `alarms`) |
| Testing | JUnit / Spring MockMvc (`LinkRetApiTests`) |
| Deployment | Multi-stage Docker (JDK 21 → JRE 21 Alpine, non-root), Render blueprint (`render.yaml`), optional Azure App Service script |

---

## Project Structure

```text
linkert/
├── pom.xml
├── Dockerfile
├── render.yaml
├── .env.example
├── scripts/
│   └── deploy-azure.ps1
├── extension/
│   ├── manifest.json            # MV3 v0.3.0 (activeTab, storage, alarms)
│   ├── popup.html
│   ├── popup.css
│   ├── popup.js
│   ├── background.js            # Opens/focuses <apiBase>/?alert=<linkId> on alarm
│   └── icon-16.png / 32 / 48 / 128
└── src/
    ├── main/
    │   ├── java/com/linkret/
    │   │   ├── LinkRetApplication.java
    │   │   ├── config/          # AsyncConfig, SecurityHeadersFilter, WebConfig
    │   │   ├── controller/      # Health, Link, Profile, GlobalExceptionHandler, dto/
    │   │   ├── model/           # Link, Alert, UserProfile, LinkStatus, AlertType
    │   │   ├── repository/      # LinkRepository, AlertRepository, UserProfileRepository
    │   │   ├── scheduler/       # AlertScheduler (30s TIME_BASED + DIGEST tracking)
    │   │   └── service/         # Link, Profile, Enrichment, LinkEnrichmentWriter, etc.
    │   └── resources/
    │       ├── application.properties
    │       ├── application-local.properties
    │       ├── application-azure.properties
    │       ├── schema.sql       # PostgreSQL reference schema
    │       └── static/          # Single-page PWA (index.html, styles.css, app.js, config.js, sw.js, manifest.json)
    └── test/
        ├── java/com/linkret/LinkRetApiTests.java
        └── resources/application-test.properties
```

---

## Getting Started Locally

### Prerequisites
- **JDK 21**
- **Maven 3.9+**

### Run with Zero-Config In-Memory H2
```bash
mvn spring-boot:run "-Dspring-boot.run.arguments=--spring.profiles.active=local"
```

Or build and run the executable JAR:
```bash
mvn clean test package
java -jar target/linkret-0.1.0-SNAPSHOT.jar --spring.profiles.active=local
```

- App UI: `http://localhost:8080`
- Health check: `http://localhost:8080/api/health` → `{"status":"ok","service":"linkret"}`
- H2 console (local profile only): `http://localhost:8080/h2-console`

*(In-memory H2 resets when the server stops; use PostgreSQL for persistent multi-day reminders.)*

---

## Environment Variables & Profiles

### Spring Profiles
| Profile | Activation | Database | Schema Mode | H2 Console |
| --- | --- | --- | --- | --- |
| default | *(unset)* | PostgreSQL (`DB_URL`, `DB_USER`, `DB_PASSWORD`) | `${JPA_DDL_AUTO:update}` | Disabled |
| `local` | `--spring.profiles.active=local` | H2 in-memory (`jdbc:h2:mem:linkret`) | `create-drop` | Enabled |
| `azure` | `SPRING_PROFILES_ACTIVE=azure` | H2 file (`/home/linkret`, overridable via `AZURE_H2_URL`) | `update` | Disabled |

### Variables
Copy `.env.example` for local reference. **Never commit `.env` or real credentials.**

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DB_URL` | Default profile | — | PostgreSQL JDBC URL (e.g., Supabase Session Pooler) |
| `DB_USER` | Default profile | — | PostgreSQL username |
| `DB_PASSWORD` | Default profile | — | PostgreSQL password |
| `PORT` | No | `8080` | HTTP server port |
| `JPA_DDL_AUTO` | No | `update` | Hibernate DDL strategy for the default profile |
| `GEMINI_API_KEY` | No | *(empty)* | Enables Gemini auto-classification; heuristics used when unset |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model name |
| `GEMINI_API_BASE` | No | `https://generativelanguage.googleapis.com` | Gemini API base URL |
| `APP_CORS_ORIGINS` | No | *(empty)* | Extra comma-separated CORS origin patterns for `/api/**` |
| `AZURE_H2_URL` | No | `jdbc:h2:file:/home/linkret;...` | Overrides H2 file path in the `azure` profile |

---

## Database Setup (Supabase PostgreSQL)

1. Create a free project on **Supabase**.
2. Open **SQL Editor** → **New query**, paste `src/main/resources/schema.sql`, and click **Run** (enabling RLS is safe because Spring Boot connects directly as the database user).
3. If you created the tables from an older version of `schema.sql`, run:
   ```sql
   ALTER TABLE links ADD COLUMN IF NOT EXISTS alert_preset VARCHAR(20) DEFAULT 'NONE';
   ALTER TABLE links ADD COLUMN IF NOT EXISTS topic_locked BOOLEAN NOT NULL DEFAULT FALSE;
   ```
4. Click **Connect** → **Direct** → **Session pooler** → **JDBC** (recommended over IPv4-only hosts like Render's free tier, and compatible with Hibernate prepared statements):
   - `DB_URL`: `jdbc:postgresql://<host>:5432/postgres` *(without trailing `?user=...&password=...`)*
   - `DB_USER`: `postgres.<project-ref>`
   - `DB_PASSWORD`: your database password

`spring.sql.init.mode=never` is configured so `schema.sql` is not re-executed on startup; Hibernate manages schema updates via `JPA_DDL_AUTO`.

---

## REST API Reference

All endpoints accept and return JSON (unless noted). Errors follow `{ "status", "error", "message", "timestamp" }`.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness check (`{"status":"ok","service":"linkret"}`) |
| `POST` | `/api/links` | Create a link (`201 Created`) and queue async enrichment |
| `GET` | `/api/links?status=ACTIVE\|DONE` | List links filtered by status |
| `GET` | `/api/links/library` | Links grouped by category (supports status filtering) |
| `GET` | `/api/links/due` | Active links with `remindAt <= now`, ordered soonest first |
| `PATCH` | `/api/links/{id}` | Partial update for note, category, or reminder (`clearReminder`, `alertPreset`, `remindAt`) |
| `PATCH` | `/api/links/{id}/remind` | Reschedule `remindAt` to an exact ISO-8601 instant (used by **Snooze 5m**) |
| `PATCH` | `/api/links/{id}/snooze?days=1` | Snooze forward by `N` days |
| `PATCH` | `/api/links/{id}/done` | Mark link as `DONE` |
| `PATCH` | `/api/links/{id}/restore` | Restore a `DONE` link back to `ACTIVE` |
| `DELETE` | `/api/links/{id}` | Delete link permanently (`204 No Content`) |
| `GET` | `/api/profile` | Read default profile (`digestTime`, `digestDays`, `timezone`) |
| `PUT` | `/api/profile` | Update digest schedule and timezone |

**Example `POST /api/links`:**
```json
{
  "url": "[https://example.com/article](https://example.com/article)",
  "userNote": "Read before Friday",
  "topicTag": "Study",
  "alertPreset": "CUSTOM",
  "remindAt": "2026-12-22T15:30:00Z"
}
```

Valid `alertPreset` values: `NONE`, `TONIGHT`, `WEEKEND`, `DIGEST`, `CUSTOM` (requires `remindAt`).

---

## Chrome Extension Setup

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Click the **LinkRet** toolbar icon, open the **LinkRet URL** field, and enter either `http://localhost:8080` or your deployed HTTPS URL (Chrome will prompt for host permission for custom URLs on first save).
4. Save a page with any reminder—when the alarm fires, `background.js` opens or focuses LinkRet at `/?alert=<linkId>` and triggers the in-app reminder card and chime.

---

## Deployment

### Render + Supabase (Docker, Free Tier)
1. Push this repository to GitHub.
2. In Render, create a **New Web Service** connected to your repo (or deploy via `render.yaml`).
   - **Runtime:** `Docker` (uses the multi-stage `Dockerfile`)
   - **Health Check Path:** `/api/health`
   - **Environment Variables:** `DB_URL`, `DB_USER`, `DB_PASSWORD`, and optional `GEMINI_API_KEY`
3. Once live, paste the `https://...onrender.com` URL into the Chrome extension's **LinkRet URL** field.

*(Note: Free-tier hosts typically sleep after idle periods and take ~30–50s to wake. Extension alarms still fire locally on Chrome and wake LinkRet when the reminder hits.)*

### Optional: Azure App Service (Single Instance)
`scripts/deploy-azure.ps1` deploys the built JAR with the `azure` profile (default app name `linkret-app`, persistent H2 file on `/home`). Do not scale out against the H2 file; use PostgreSQL for multi-instance hosting.

---

## Verification

```bash
# Run API tests and package executable JAR (requires JDK 21)
mvn clean test package

# Validate JavaScript syntax across web app and extension
node --check src/main/resources/static/app.js
node --check src/main/resources/static/sw.js
node --check src/main/resources/static/config.js
node --check extension/popup.js
node --check extension/background.js
```

---

## Security & Known Limitations

- **Single-user / no authentication:** LinkRet uses a single default profile (`demo@linkret.local`). Anyone who can reach a deployed URL can view and modify its links and settings—intended for personal use unless authentication is added.
- **Browser audio policy:** Browsers require one click/interaction on the page before Web Audio playback is unlocked.
- **Chrome alarm timing:** Chrome may defer very short `chrome.alarms` intervals by up to ~a minute depending on browser state.
- **Strict CSP & SSRF guards:** Served with `script-src 'self'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and SSRF IP blocking with redirects disabled in Jsoup.