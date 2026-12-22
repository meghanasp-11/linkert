# AGENTS.md — LinkRet (Link + Alert)

## Project Goal

**LinkRet** is a single-window, dark-mode link manager with smart reminders. It saves links with an optional note and categories, then delivers in-app reminder cards, a repeating chime and a flashing tab title instead of noisy OS notifications. The frontend is one cohesive page served at `/` (`index.html` + capture panel on top + saved library below), backed by a Spring Boot REST API and a Chrome MV3 extension.

### Core Features

1. **Quick Capture**
   - URL (http/https, <= 2048 chars) + Short Note (<= 500 chars)
   - Category picker: `Auto (General)` plus custom user categories (`localStorage` key `linkret.categories.v1`, merged with backend `topicTag`s) and inline `+ New Category`
   - Reminder chips: `No alert`, `2 min`, `15 min`, `1 hr`, `Tonight 8 PM`, `Tomorrow 9 AM`, `2 days`, `3 days`, `5 days`, `Digest`
   - Custom timer (minutes/hours/days, up to 30 days), exact `datetime-local`, and a live human-readable preview
2. **Saved Library (same page)**
   - Search, category filters, sort (Newest, Oldest, Reminder Soonest, Shortest), Active/Done toggle
   - Cards with thumbnail/domain fallback, clickable title, domain, note, category badge, reminder badge
   - Actions: Open, Edit, Snooze (+1 day), Done / Restore, Delete with confirm
   - Distinct empty states (`No links saved yet` vs no filter matches + Clear Filters)
3. **Standalone In-App Alarm Engine**
   - Web Audio two-tone chime every 2.5 seconds while any alert card is active; `AudioContext` unlocks on first user interaction
   - Floating alert stack (`#notifStack`): `Open Link`, `Snooze 5m` (`PATCH /api/links/{id}/remind`), `Dismiss`
   - Flashing tab title between `🔔 Reminder Due! — LinkRet` and `LinkRet`
   - Polls `/api/links/due` every 5 seconds, silent library sync every 60 seconds and on `visibilitychange`
   - Fired-alert dedupe in `localStorage` `linkret.firedAlerts.v1` keyed `linkId|remindAtIso`, pruned after 14 days and capped at 500
4. **Deep links / share target**
   - `/?url=...&title=...&text=...` prefills Quick Capture (PWA share target)
   - `/?alert=<linkId>` highlights the card and triggers its alert if due
5. **Async Enrichment**
   - Jsoup title, OG/Twitter image and YouTube thumbnail with SSRF guard (blocks localhost/private/link-local/internal hosts; redirects disabled)
   - Optional Gemini (`GEMINI_API_KEY`) + general-purpose heuristics (`General`, `Video`, `Article`, `Social`, `Shopping`, `Coding`, `Design`)
   - Custom user categories are locked (`Link.topicLocked`) and never overwritten; only blank/`General` links are auto-classified
6. **Scheduler**
   - `@Scheduled(fixedRate = 30000)` records due `TIME_BASED` and bundled `DIGEST` alerts with dedupe; runs cleanly when VAPID keys are unset
7. **Chrome Extension (MV3)**
   - `extension/manifest.json`: `activeTab`, `storage`, `alarms`; host permissions for localhost/127.0.0.1; optional `https://*/*`, `http://*/*`
   - Dark popup matching the app; auto-fills tab URL/title; category sync with `<apiBase>/api/links/library` and `chrome.storage.local`; same reminder picker; configurable LinkRet URL in `chrome.storage.sync`
   - On save, posts to `<apiBase>/api/links`, schedules `chrome.alarms.create("linkret:" + link.id, { when })` when a reminder time is returned, and stores `{ linkId, apiBase }` in `chrome.storage.local`
   - `background.js` listens for alarms and opens/focuses `<apiBase>/?alert=<linkId>` so the in-app alarm rings

## Tech Stack (100% Free Tier)

- **Backend**: Java 21, Spring Boot `3.5.16` (Maven), Spring Web, Spring Data JPA, PostgreSQL JDBC Driver, Lombok, `@Async`, `@Scheduled`
- **Database**: default/Docker/Render profile uses PostgreSQL via `DB_URL`, `DB_USER`, `DB_PASSWORD`; H2 in-memory for zero-config local dev (`--spring.profiles.active=local`); H2 file under `/home` for the optional Azure F1 profile (`--spring.profiles.active=azure`)
- **Enrichment**: Jsoup `1.24.1` + optional Gemini API free tier
- **Frontend**: vanilla HTML/CSS/JS PWA served from `src/main/resources/static/` (strict CSP, no inline scripts/handlers)
- **Extension**: Chrome Manifest V3 in `extension/` with `background.js` service worker
- **Alerts**: standalone in-app pop-ups/chime/title flash; no OS Notification or PushManager UI

## Package & Folder Structure

```text
D:\Projects\linkert\
├── pom.xml                                  # Maven build (com.linkret:linkret, Java 21, Spring Boot 3.5.16)
├── .env.example                             # Environment variable template
├── Dockerfile                               # Multi-stage JDK21 -> JRE21 Alpine container (non-root, PORT)
├── render.yaml                              # Render Blueprint (free Docker web service, /api/health)
├── scripts/deploy-azure.ps1                 # Optional Azure App Service F1 jar deploy helper
├── .gitignore
├── README.md                                # Setup, deployment, extension, API reference
├── AGENTS.md
└── src/
    ├── main/
    │   ├── java/com/linkret/
    │   │   ├── LinkRetApplication.java      # @SpringBootApplication, @EnableAsync, @EnableScheduling
    │   │   ├── model/                       # JPA entities & enums (Link, UserProfile, Alert)
    │   │   ├── repository/                  # Spring Data JPA repositories
    │   │   ├── service/                     # LinkService, EnrichmentService, LinkEnrichmentWriter, ProfileService, PushNotificationService
    │   │   ├── controller/                  # REST controllers & DTOs (Health, Link, Profile)
    │   │   ├── scheduler/                   # AlertScheduler (time-based + digest bundling)
    │   │   └── config/                      # AsyncConfig, WebConfig (CORS), SecurityHeadersFilter
    │   └── resources/
    │       ├── application.properties       # Env-var config (default PostgreSQL)
    │       ├── application-local.properties # H2 in-memory + /h2-console
    │       ├── application-azure.properties # Optional Azure F1 H2 file profile
    │       ├── schema.sql                   # PostgreSQL reference schema
    │       └── static/                      # Single-window PWA
    │           ├── index.html               # Capture panel + library + modals + alert stack
    │           ├── styles.css               # Dark slate design system
    │           ├── app.js                   # Capture, library, alarm engine, deep links
    │           ├── config.js                # Optional window.LINKRET_API_BASE
    │           ├── manifest.json / sw.js    # PWA manifest, share target, offline app shell
    │           └── icons/                   # App icons
    └── test/
        ├── java/com/linkret/                # Spring Boot + MockMvc tests
        └── resources/application-test.properties
```

## Extra Folder

```text
extension/
├── manifest.json
├── background.js
├── popup.html
├── popup.css
├── popup.js
└── icon-16.png / icon-32.png / icon-48.png / icon-128.png
```

## Conventions & Guardrails

- **Zero hardcoded secrets**: source credentials and keys from environment variables (`DB_URL`, `DB_USER`, `DB_PASSWORD`, `GEMINI_API_KEY`, optional `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`). Never commit `.env`.
- **No paid services**: every tool, dependency, host and API stays on free tiers.
- **Layered backend**: `controller` -> `service` -> `repository` -> `model`; constructor injection via `@RequiredArgsConstructor`; DTO records on API boundaries.
- **Non-blocking capture**: Jsoup/Gemini enrichment runs asynchronously after commit and only writes enrichment-owned fields.
- **Never overwrite custom categories**: `LinkEnrichmentWriter` skips topic updates when `topicLocked` is true or the existing tag is a non-`General` category.
- **No OS push UI in the frontend**: alarms are standalone in-app pop-ups, chime and title flash. Backend push code remains optional and must not fail when VAPID keys are blank.
- **Thin frontend**: vanilla HTML/CSS/JS only; keep `script-src 'self'` CSP compatibility (no inline scripts or event handlers).
- **CSS/JS/HTML/JSON hygiene**: UTF-8 without BOM; no stray escaped quotes in generated files.
- **Local verification**: use `local` profile with H2 when testing without PostgreSQL credentials; run `mvn clean test package`, `node --check` on JS files, and verify the UI at 390px and desktop widths.
