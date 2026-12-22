# AGENTS.md — LinkRet.java (Link + Alert)

## Project Goal
**LinkRet.java** is a Java developer's reading library with smart alerts. It saves the Java docs, Spring Boot guides, JVM deep dives, conference talks and repos worth returning to, then replaces passive bookmarks with active, context-aware reminders designed to avoid notification fatigue. The frontend is split into three dedicated pages: `/` (landing), `/save` (dedicated save link page), and `/library` (saved links library).

### Core Features
1. **Frictionless Capture**
   - Dedicated `/save` page with URL, note, Java topic picker, reminder presets/custom timers/exact date-time
   - Progressive Web App (PWA) **Web Share Target** → `/save` (mobile Share -> LinkRet)
   - **Chrome Extension (Manifest V3)** in a separate `extension/` folder
2. **Smart Alerts**
   - **Time-based**: e.g., "Tonight 8 PM", "This weekend", exact date/time
   - **Duration / Mood-based**: e.g., "I have 10 mins free" (`/library?mood=10`)
   - **Study-Session Bundling**: daily/weekly curated digests instead of noisy one-off pings
3. **Saved Library** (`/library`)
   - Search, Java topic filters + custom topics, reading-time filter, sort, open, edit, snooze, done, delete, digest/notification settings
4. **Java-First Theme**
   - Java reading topics (Core Java, Spring Boot, JVM Internals, Concurrency, Java 21, Testing, Build Tools, General), Java code lab on the landing hero, Java illustrations, Java blue/amber palette throughout

## Tech Stack (100% Free Tier)
- **Backend**: Java 21, Spring Boot `3.5.16` (Maven), Spring Web, Spring Data JPA, PostgreSQL JDBC Driver, Lombok, `@Async`, `@Scheduled`
- **Database**: default/Render/Docker profile uses PostgreSQL via JDBC environment variables (`DB_URL`, `DB_USER`, `DB_PASSWORD`); H2 runtime/test database for zero-config local dev (`--spring.profiles.active=local`) and persistent H2 file storage on App Service persistent `/home` for Azure F1 (`--spring.profiles.active=azure`)
- **Enrichment**: Jsoup (`1.24.1`) for metadata/thumbnails + Gemini API free tier for `topic_tag` and `est_duration_mins`
- **Push Notifications**: `webpush-java` with VAPID keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`); when unconfigured, in-app alerts still work and `/api/profile/push-config` reports `configured: false`
- **Frontend**: Thin vanilla HTML/CSS/JS PWA served from `src/main/resources/static/` (strict CSP, no inline scripts or event handlers)
- **Browser Extension**: Chrome Manifest V3 capture popup in `extension/` (icons in `extension/icon-*.png`)

## Package & Folder Structure
```text
d:/Project/linkert/
├── pom.xml                                  # Maven build (com.linkret:linkret, Java 21, Spring Boot 3.5.16)
├── .env.example                             # Template for required environment variables
├── Dockerfile                               # Single-container build (UI + API) for Render/Docker
├── render.yaml                              # Render Blueprint (free Docker web service)
├── scripts/deploy-azure.ps1                 # One-command Azure App Service F1 jar deploy
├── .gitignore                               # Java/Maven/env/IDE ignores
├── AGENTS.md                                # Project context, conventions, and 5-step plan
└── src/
    ├── main/
    │   ├── java/com/linkret/
    │   │   ├── LinkRetApplication.java      # Entry point (@SpringBootApplication, @EnableAsync, @EnableScheduling)
    │   │   ├── model/                       # JPA entities & enums
    │   │   ├── repository/                  # Spring Data JPA repositories
    │   │   ├── service/                     # Business logic, enrichment, Gemini, Web Push
    │   │   ├── controller/                  # REST controllers + PageController (/save, /library routes)
    │   │   ├── scheduler/                   # @Scheduled alert triggers & digest bundling
    │   │   └── config/                      # Async executor, CORS, WebClient/RestClient, security/app properties
    │   └── resources/
    │       ├── application.properties       # Env-var config (default: PostgreSQL)
    │       ├── application-local.properties # Local H2 in-memory profile (`local`)
    │       ├── application-azure.properties # Azure App Service F1 H2 file profile (`azure`)
    │       └── static/                      # Thin vanilla HTML/CSS/JS PWA assets
    │           ├── index.html               # Landing page only
    │           ├── save.html                # Dedicated Save Link page
    │           ├── library.html             # Saved library page + edit/settings modals
    │           ├── app.js                   # Shared page-aware frontend logic
    │           ├── styles.css               # Java-themed design system
    │           ├── sw.js / manifest.json / config.js
    │           └── images/                  # Java SVG hero illustrations
    └── test/
        └── java/com/linkret/                # Spring Boot & unit tests
```

## Conventions & Guardrails
- **Zero hardcoded secrets**: Always source credentials and keys from environment variables (`DB_URL`, `DB_USER`, `DB_PASSWORD`, `GEMINI_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`). Never commit `.env`.
- **No paid services**: Every tool, dependency, hosting target, and API must stay on free tiers.
- **Keep backend clean and layered**: `controller` -> `service` -> `repository` -> `model`; use constructor injection (`@RequiredArgsConstructor` with `final` fields) and explicit DTOs/records on API boundaries.
- **Non-blocking capture**: Saving a link should return quickly; Jsoup scraping and Gemini API calls run via `@Async` so capture stays frictionless.
- **No notification fatigue**: Respect scheduled windows, quiet hours, and digest bundling in `scheduler/`.
- **Thin frontend**: Vanilla HTML/CSS/JS only (no heavy SPA bundler required). Keep `src/main/resources/static/` lightweight and mobile-first.
- **Local verification**: Use the `local` profile (`--spring.profiles.active=local`) with H2 when testing without Supabase credentials.
- **Maven build**: Note `spring-boot-starter-parent` `3.5.16` uses `maven-compiler-plugin` configured with Lombok in `annotationProcessorPaths`.

## 5-Step Build Plan (completed)
1. **Step 1 — Project Scaffold & Documentation**: Maven Spring Boot skeleton, `.env.example`, `.gitignore`, `AGENTS.md`.
2. **Step 2 — Domain Model, Persistence & Core Capture API**: JPA entities/repositories, DTOs, REST endpoints.
3. **Step 3 — Async Enrichment Pipeline**: Jsoup metadata/thumbnail extraction + Gemini free-tier Java topic classification (`topic_tag`, `est_duration_mins`).
4. **Step 4 — Smart Alerts, Digest Bundling & Web Push**: `webpush-java` (VAPID), push subscription endpoints, time/mood alerts, `@Scheduled` digest bundling.
5. **Step 5 — Thin PWA & Chrome Extension (MV3)**: Java-themed landing + dedicated `/save` + `/library` pages, Service Worker, Web Share Target, Manifest V3 extension in `extension/`.
