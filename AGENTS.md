# AGENTS.md — LinkRet (Link + Alert)

## Project Goal
**LinkRet** is a cross-platform link-saving and smart-alert application for YouTube, Instagram, and the open web. It eliminates the "digital graveyard" of forgotten bookmarks by replacing passive storage with active, context-aware alerts designed to avoid notification fatigue.

### Core Features
1. **Frictionless Capture**
   - Progressive Web App (PWA) **Web Share Target** (mobile Share -> LinkRet)
   - **Chrome Extension (Manifest V3)** in a separate `extension/` folder
2. **Smart Alerts**
   - **Time-based**: e.g., "Tonight 8 PM", "This weekend"
   - **Duration / Mood-based**: e.g., "I have 10 mins free"
   - **Study-Session Bundling**: daily/weekly curated digests instead of noisy one-off pings

## Tech Stack (100% Free Tier)
- **Backend**: Java 21, Spring Boot `3.5.16` (Maven), Spring Web, Spring Data JPA, PostgreSQL JDBC Driver, Lombok, `@Async`, `@Scheduled`
- **Database**: Supabase PostgreSQL via JDBC environment variables (`DB_URL`, `DB_USER`, `DB_PASSWORD`), plus H2 runtime/test database for zero-config local dev (`--spring.profiles.active=local`)
- **Enrichment**: Jsoup (`1.24.1`) for metadata/thumbnails + Gemini API free tier for `topic_tag` and `est_duration_mins`
- **Push Notifications**: `webpush-java` with VAPID keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`); when unconfigured, in-app alerts still work and `/api/profile/push-config` reports `configured: false`
- **Frontend**: Thin vanilla HTML/CSS/JS PWA served from `src/main/resources/static/` (strict CSP, no inline scripts or event handlers)
- **Browser Extension**: Chrome Manifest V3 capture popup in `extension/` (icons in `extension/icon-*.png`)

## Package & Folder Structure
```text
d:/Project/linkert/
├── pom.xml                                  # Maven build (com.linkret:linkret, Java 21, Spring Boot 3.5.16)
├── .env.example                             # Template for required environment variables
├── .gitignore                               # Java/Maven/env/IDE ignores
├── AGENTS.md                                # Project context, conventions, and 5-step plan
└── src/
    ├── main/
    │   ├── java/com/linkret/
    │   │   ├── LinkRetApplication.java      # Entry point (@SpringBootApplication, @EnableAsync, @EnableScheduling)
    │   │   ├── model/                       # JPA entities & enums
    │   │   ├── repository/                  # Spring Data JPA repositories
    │   │   ├── service/                     # Business logic, enrichment, Gemini, Web Push
    │   │   ├── controller/                  # REST controllers & Share Target endpoints
    │   │   ├── scheduler/                   # @Scheduled alert triggers & digest bundling
    │   │   └── config/                      # Async executor, CORS, WebClient/RestClient, security/app properties
    │   └── resources/
    │       ├── application.properties       # Env-var config (default: PostgreSQL; `local` profile: H2)
    │       └── static/                      # Thin vanilla HTML/CSS/JS PWA assets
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

## 5-Step Build Plan
1. **Step 1 — Project Scaffold & Documentation** *(current)*: Check Java/Maven, scaffold Maven Spring Boot skeleton, `.env.example`, `.gitignore`, `AGENTS.md`, and verify `mvn test-compile`.
2. **Step 2 — Domain Model, Persistence & Core Capture API**: Design JPA entities/repositories, DTOs, and REST endpoints for saving, listing, filtering, updating, and completing links.
3. **Step 3 — Async Enrichment Pipeline**: Add Jsoup metadata/thumbnail extraction and Gemini API free-tier classification (`topic_tag`, `est_duration_mins`) triggered via `@Async`.
4. **Step 4 — Smart Alerts, Digest Bundling & Web Push**: Integrate `webpush-java` (VAPID), push subscription endpoints, time-based/duration/mood alert matching, and `@Scheduled` digest bundling.
5. **Step 5 — Thin PWA & Chrome Extension (MV3)**: Build the mobile-first vanilla HTML/CSS/JS PWA (with Service Worker & Web Share Target) in `src/main/resources/static/` and the Chrome Manifest V3 extension in `extension/`.
