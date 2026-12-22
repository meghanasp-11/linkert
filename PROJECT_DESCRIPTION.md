# LinkRet.java — Complete Project Description

> **LinkRet.java (Link + Alert)** is a Java developer's reading library with smart reminders. It is a single Spring Boot service that serves an installable, offline-capable vanilla-JS PWA and a REST API from one origin, backed by JPA/Hibernate, with asynchronous metadata enrichment, a 30-second alert scheduler, digest bundling, and Web Push. A companion Chrome Manifest V3 extension provides one-click capture from any browser tab.

**Live deployment:** <https://linkret-java.azurewebsites.net> — Azure App Service Linux **F1 free tier** (`uaenorth`, HTTPS-only, `azure` profile with a persistent H2 file database).

This document is the exhaustive reference for the project: product behavior, architecture, frontend and backend internals, database model, REST API, PWA/service worker, Chrome extension, configuration, deployment, verification evidence, known limitations, repository file map, and the work that was performed. It was written from a direct inspection of every source, configuration, and frontend file in the repository and from live verification runs against the deployed app.

---

## Table of Contents

1. [Product Overview](#1-product-overview)
2. [Live Deployment and Current Status](#2-live-deployment-and-current-status)
3. [Architecture](#3-architecture)
4. [Detailed Frontend](#4-detailed-frontend)
5. [Progressive Web App, Service Worker, and Manifest](#5-progressive-web-app-service-worker-and-manifest)
6. [Detailed Backend](#6-detailed-backend)
7. [REST API Reference](#7-rest-api-reference)
8. [Data Model and Persistence](#8-data-model-and-persistence)
9. [Chrome Extension (Manifest V3)](#9-chrome-extension-manifest-v3)
10. [Configuration and Environment Variables](#10-configuration-and-environment-variables)
11. [Build, Run, and Deployment](#11-build-run-and-deployment)
12. [Verification and Test Evidence](#12-verification-and-test-evidence)
13. [Work Performed (Chronological Record)](#13-work-performed-chronological-record)
14. [Known Limitations and Notes](#14-known-limitations-and-notes)
15. [Repository File Map](#15-repository-file-map)
16. [Quick Reference](#16-quick-reference)

---

## 1. Product Overview

### 1.1 The problem

Java developers constantly encounter material worth returning to: official Java docs, Spring Boot guides, JVM deep dives, conference talks, testing articles, and GitHub repositories. Standard bookmarks and "read later" lists fail because they are passive: saved links pile up, are never surfaced at the right moment, and reading-time context (a 10-minute break versus a weekend) is lost.

### 1.2 The solution

**LinkRet.java** stores a link with a short note, a Java topic, and an estimated reading duration, then replaces passive bookmarking with **active, context-aware reminders** designed to avoid notification fatigue:

- **Frictionless capture** — a dedicated `/save` page, a PWA Web Share Target (mobile share sheet → `/save`), and a Chrome MV3 extension popup for one-click saving from any tab.
- **Smart alerts** — time-based reminders (a specific local time or a preset such as "Tonight 8 PM" or "This weekend"), **duration / mood-based** discovery ("I have 10 minutes free" → `/library?mood=10`), and **digest bundling** (a daily or weekly seeded digest rather than many noisy one-off pings).
- **A saved library** — search, Java topic filters plus custom topics, a reading-time filter, five sort orders, open/edit/snooze/done/delete actions, and notification/digest settings.
- **A Java-first identity** — a Java reading topic taxonomy, an interactive Java code lab on the landing hero, Java illustrations, and a Java blue/amber design system ("Apple-inspired" clean surfaces, tight typography, generous spacing, restrained color).

### 1.3 Core features

| Area | Capabilities |
| --- | --- |
| Capture | `/save` form (URL, note, Java topic picker, quick timer chips, preset reminders, custom timer, exact date-time), PWA share target, Chrome MV3 extension, 4 starter links on the save page |
| Enrichment | Asynchronous Jsoup title/thumbnail extraction, YouTube thumbnail derivation, Gemini free-tier classification of `topic_tag` and `est_duration_mins`, deterministic keyword heuristics when Gemini is unconfigured or fails |
| Alerts | Due-link scheduler every 30 s, time-based push + in-app alerts, per-user daily/weekly digest bundling, deduplication by scheduled time, digest time window, caps on digest body length |
| Library (`/library`) | Search, topic chips (default + custom), mood/duration chips (all / 5 / 15 / 30 min), 5 sort modes, reminder status display, edit modal, snooze (+2 days), mark done, delete, settings modal (digest time, digest days, timezone, Web Push enable, test alert) |
| In-app notifications | Bottom-right alert stack, Web Audio chime, title flash, snooze 5 minutes, dismiss, fired-alert dedupe in `localStorage`, 5-second due polling and 60-second silent library reload |
| PWA | Installable manifest, app shortcuts, Web Share Target, service worker app-shell precache + offline fallback, Web Push `push`/`notificationclick`/`pushsubscriptionchange` handlers |
| Extension | Chrome Manifest V3 popup, auto-fill current tab URL/title, note, categories synced with the PWA, reminder chips + custom/exact timers, configurable API base, opens saved library item |
| Backend | Spring Boot 3.5.16, Java 21, Spring Web, Spring Data JPA, PostgreSQL for default/Docker/Render, H2 for local and Azure F1, Lombok, Jsoup 1.24.1, `@Async` enrichment executor, `@Scheduled` alert scheduler, in-house RFC 8291/8188 Web Push encryption, VAPID ES256 JWT, strict security headers/CSP and CORS |
| Free-tier hosting | Azure App Service Linux F1 (live), Render free Docker web service + external free PostgreSQL (blueprint provided), local H2 profile |

### 1.4 Design goals and constraints

- **100% free tier**: no paid tools, APIs, databases, or hosting. Gemini free tier is optional.
- **Zero hardcoded secrets**: all credentials come from environment variables or Spring properties bound to env vars; `.env` is git-ignored.
- **One deployable artifact**: the Spring Boot JAR serves both the static PWA (`src/main/resources/static/`) and `/api/**` from the same origin, so no separate frontend host or CORS configuration is needed by default.
- **Non-blocking capture**: saving returns immediately (HTTP 201) and enrichment runs asynchronously after transaction commit.
- **Thin frontend**: vanilla HTML/CSS/JS, no framework or bundler, strict CSP with no inline scripts or inline event handlers.
- **No notification fatigue**: custom presets, quiet digest bundling, single digest per day/window, snooze controls, and dedupe.

---

## 2. Live Deployment and Current Status

### 2.1 Live endpoint

| Property | Value |
| --- | --- |
| Public URL | <https://linkret-java.azurewebsites.net> |
| Hosting | Azure App Service, Linux, **F1 (free) tier**, single instance |
| Resource group / plan / app | `linkret-rg` / `linkret-plan` / `linkret-java` |
| Region | `uaenorth` (UAE North; allowed by the student subscription's region policy) |
| Subscription | Azure for Students (`b13d2f24-905a-4874-b0cd-3c1fa4a43d02`) |
| Runtime | Java 21, Spring Boot 3.5.16 executable JAR (`target/linkret-0.1.0-SNAPSHOT.jar`) |
| Active profile | `azure` (H2 file database at `/home/linkret.mv.db` on persistent `/home` storage) |
| Transport | HTTPS only (HTTP → 301 HTTPS), FTPS disabled, minimum TLS 1.2, HTTP/2 enabled |
| Push | VAPID keys configured (`/api/profile/push-config` → `configured: true`, 87-char public key); Gemini key unset (heuristics used) |
| App settings | `SPRING_PROFILES_ACTIVE=azure`, `WEBSITES_CONTAINER_START_TIME_LIMIT=300`, `JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=65 -XX:+UseSerialGC -XX:TieredStopAtLevel=1`, VAPID keys |
| Live data state | Library empty (all test links cleaned up); profile defaults restored: `digestTime=20:00:00`, `digestDays=SUN`, `timezone=Asia/Kolkata`, `email=demo@linkret.local` |

### 2.2 Live routes verified

All of the following returned HTTP 200 on the live deployment, with HTTP requests redirected to HTTPS:

- Pages: `/`, `/save`, `/library`
- Frontend assets: `/config.js`, `/app.js`, `/styles.css`, `/manifest.json`, `/sw.js`
- API: `/api/health` → `{"service":"linkret","status":"ok"}`, `/api/profile`, `/api/profile/push-config`, `/api/links/library`, `/api/links/due`, `/api/links/mood?maxMins=10`

### 2.3 Current repository state

| Item | State |
| --- | --- |
| Branch | `main` |
| HEAD | `6fcc932` — "Add Azure F1 deployment profile and point extension at hosted app" |
| Prior commits | `6eef496` ("Push"), `ccc8d9d` ("Initial") (plus earlier initial commits `2c2205e`, `80031e8` in history) |
| Working tree | Clean at the time of the deployment work; this description document is added on top |
| Remote | `origin` → `https://github.com/meghanasp-11/linkert.git`; **local `main` is ahead of `origin/main` by one commit** |
| Push status | **Blocked** — `git push` fails with HTTP 403 because the authenticated GitHub account (`Nareshm03`) has pull-only access to `meghanasp-11/linkert`. The commit exists locally only. |
| Tests | `src/test` does not exist; `mvn test` succeeds with 0 tests |
| Build | Maven build compiles cleanly with Java 21 |

> **Important:** The Azure deployment is running the built application from commit `6fcc932`. The GitHub remote does not yet contain that commit because of the push permission error.

---

## 3. Architecture

### 3.1 High-level diagram

```text
                          ┌─────────────────────────────────────────────┐
                          │            Browser / PWA client             │
                          │  /  (landing)   /save   /library            │
                          │  app.js + styles.css + config.js            │
                          │  manifest.json + sw.js + icons/images       │
                          └───────────────┬─────────────────────────────┘
                                          │ same-origin HTTP(S)
        ┌─────────────────────────────────┼──────────────────────────────────┐
        │                                 │                                  │
┌───────▼────────┐              ┌─────────▼───────────┐            ┌─────────▼──────────┐
│ Chrome MV3     │              │  Spring Boot 3.5.16 │            │  Service Worker    │
│ extension      │──POST /api──▶│  (Java 21, port 8080│◀──fetch────│  cache + push      │
│ (popup.html/js)│  /links      │  or $PORT)          │            │  notifications     │
└────────────────┘              └─────────┬───────────┘            └─────────┬──────────┘
                                          │                                  │ Web Push
                    ┌─────────────────────┼──────────────────────┐           │ (VAPID + aes128gcm)
                    │                     │                      │           ▼
             ┌──────▼──────┐     ┌────────▼────────┐    ┌────────▼──────┐  Push service
             │ Controllers │     │   Scheduler     │    │ Static PWA    │  (FCM/Mozilla/APNs)
             │ + Filters   │     │ AlertScheduler  │    │ resources     │
             │ + Advice    │     │ every 30s       │    └───────────────┘
             └──────┬──────┘     └────────┬────────┘
                    │                     │
             ┌──────▼─────────────────────▼──────┐
             │ Services                          │
             │ LinkService  ProfileService       │
             │ EnrichmentService (async)         │
             │ LinkEnrichmentWriter (short tx)   │
             │ PushNotificationService           │
             └──────┬─────────────────────┬──────┘
                    │                     │
          ┌─────────▼──────┐    ┌─────────▼──────────┐      ┌─────────────────────────┐
          │ JPA Repositories│──▶ │ Hibernate / JPA DB │      │ External (outbound)     │
          │ Link, Alert,    │    │ Azure: H2 file     │      │ Jsoup page fetch        │
          │ UserProfile     │    │ Local: H2 memory   │      │ Gemini generateContent  │
          └─────────────────┘    │ Default: Postgres  │      │ Web Push endpoints      │
                                 └────────────────────┘      └─────────────────────────┘
```

### 3.2 Runtime request flows

**A. Saving a link (`POST /api/links`)**

1. `LinkController.create` receives `CreateLinkRequest` (JSON, validated).
2. `LinkService.create` determines the current profile (`ProfileService.getOrCreateDefaultProfile()`), validates/normalizes URL, note, topic and duration, computes `platform` from the URL, resolves the alert preset/remind time against the profile timezone, and saves an `ACTIVE` `Link` with `alertPreset` and optional `remindAt`.
3. A transaction synchronization (`afterCommit`) triggers `EnrichmentService.enrichAsync(linkId)` so metadata fetching never blocks the HTTP response.
4. The controller returns HTTP 201 with the serialized link (initial title null until enrichment completes).
5. `EnrichmentService` (on `enrichmentExecutor`) fetches the page with Jsoup under SSRF and size/time limits, extracts title/thumbnail, then requests a Gemini topic/duration classification (or falls back to heuristics), and `LinkEnrichmentWriter` persists only the enrichment-owned fields in a short transaction. The frontend silently refreshes to show the enriched metadata.

**B. Library read and client filtering (`GET /api/links/library`)**

1. `LinkService.library()` loads the profile's `ACTIVE` links ordered newest-first and groups them into a `Map<topic, List<Link>>`.
2. The frontend flattens the grouped map into a list, derives topic chips (persisted custom topics merged with backend group keys), and performs search, topic filter, mood/duration filter, and sorting entirely client-side.
3. `GET /api/links/due` and `GET /api/links/mood?maxMins=` provide server-side filtered sets used for reminders and mood deep links.

**C. Alert evaluation and push delivery (every 30 seconds)**

1. `AlertScheduler.checkTimeBasedAlerts` finds `ACTIVE` links with `remindAt <= now`, dedupes against already-persisted `TIME_BASED` alerts for the same link and scheduled time, records an `Alert` row, and calls `PushNotificationService.sendPush(...)`.
2. `AlertScheduler.checkDigests` iterates every profile, checks whether today matches the profile's digest days and whether the current local time is within the digest window (`digestTime` to `digestTime + 20 min`), dedupes `DIGEST` alerts for the user and scheduled time, collects eligible `ACTIVE` links without a timed reminder (preset empty or `DIGEST`), writes one digest `Alert`, and pushes a single notification whose body lists up to five titles plus "+N more".
3. `PushNotificationService` builds the notification payload; if VAPID keys or a subscription are missing it logs `[PUSH-LOG]` and returns. Otherwise it creates an ES256 VAPID JWT, encrypts the payload with `aes128gcm` (RFC 8291/8188, P-256 ECDH + HKDF-SHA256 + AES-GCM), and POSTs it to the subscription endpoint. Delivery failures log `[PUSH-FAIL]` but never fail the scheduler.
4. On an open page, the frontend also polls `/api/links/due` every 5 seconds and raises in-app alert cards with chime and title flash, even when Web Push is unavailable.

**D. Offline/PWA flow**

1. `sw.js` precaches the shell (pages, JS, CSS, manifest, icons) into cache `linkret-shell-v7`, optionally pointed at a cross-origin API base via a query string.
2. Navigations use network-first with fallback to the cached page or a 503 offline response; static assets use stale-while-revalidate; `/api/` and `/h2-console` requests bypass the cache.
3. The service worker handles `push`, `notificationclick` (focus/navigate or open a window), and `pushsubscriptionchange` (re-subscribe and upload the new subscription).

**E. Chrome extension flow**

1. Popup loads the active tab URL/title, note, categories (local + backend library keys) and reminder chips.
2. On Save, it verifies/requests optional host permission for a custom API host, POSTs `/api/links`, shows the server's confirmation (e.g., `Saved in "Spring Boot" · no alert.`), and can open the saved link on `/library?link=<id>` in the hosted app.

### 3.3 Layering and boundaries

- `controller` → `service` → `repository` → `model`; DTO records only on API boundaries; constructor injection via Lombok `@RequiredArgsConstructor`.
- Cross-cutting concerns: `config/SecurityHeadersFilter` (servlet filter adding CSP/security headers), `config/WebConfig` (CORS on `/api/**`), `config/AsyncConfig` (bounded enrichment executor), `controller/GlobalExceptionHandler` (uniform JSON errors).
- The service worker and frontend never call external APIs directly; all data goes through `/api/**` (or a configured API base).
- Outbound network access exists in exactly two services: Jsoup + Gemini in `EnrichmentService`, and push delivery in `PushNotificationService`. Jsoup is protected by an explicit SSRF guard.

---

## 4. Detailed Frontend

The frontend is a dependency-free, mobile-first PWA served from `src/main/resources/static/`. It consists of **three HTML pages** (`index.html`, `save.html`, `library.html`) sharing one stylesheet (`styles.css`, 3,540 lines), one runtime script (`app.js`, 2,094 lines), and one tiny config script (`config.js`). There is no bundler, framework, or inline JavaScript — the strict CSP (`script-src 'self'`) forbids inline scripts and inline event handlers.

`config.js` exposes `window.LINKRET_API_BASE` (empty string on same-origin Azure/Render deployments, so all API calls go to `/api/...`; a split frontend/backend deployment can set it to an API origin). `app.js` reads that base and runs one shared page-aware initializer based on `<body data-page="home|save|library">`.

### 4.1 Page routing and shared shell

`PageController` (Spring MVC) forwards the clean URLs to the static HTML files:

| Route | Served file | `data-page` | Purpose |
| --- | --- | --- | --- |
| `/` | `index.html` | `home` | Landing page |
| `/save` | `save.html` | `save` | Dedicated capture page (also PWA share target) |
| `/library` | `library.html` | `library` | Saved library, edit modal, settings modal |

Every page shares the same document shell:

- `<head>`: charset, `viewport-fit=cover`, title, description, `theme-color` (`#f8fbfd` on home, `#f4fafd` on save/library), `color-scheme: light`, iOS web-app meta (`apple-mobile-web-app-capable`, status bar style, title `LinkRet.java`), canonical link, `manifest.json`, 32 px favicon, Apple touch icon, `styles.css`.
- **Skip link** (`Skip to content` → `#main-content`) for keyboard/screen-reader users.
- **Top navigation** (`header.nav#siteNav`): brand link with the 192 px app icon and wordmark `LinkRet.java` (the `.java` suffix styled as an accent dot), section anchor links (`Features`, `How it works`, `Toolkit`, `FAQ` — on save/library pages they point back to `/#...`), a `Library` pill linking to `/library`, and a primary `Save Link` button linking to `/save`.
- **Footer** (`footer.page-footer`): brand lockup and tagline "Save the Java you mean to read. Every link, right on time.", two link columns (`Explore`: Features / How it works / Toolkit / FAQ; `Actions`: Save a Java link / Saved library / Settings), and a base line with the 2026 copyright, "Built with Java 21 + Spring Boot", and "Works offline as an installable PWA."
- **Global overlays** at the end of `<body>`: `#notifStack` (in-app alert container, `aria-live="assertive"`), `#toast` (transient status toast, `role="status"` `aria-live="polite"`, hidden by default).
- Scripts loaded at the end: `/config.js` then `/app.js` with `defer`.

### 4.2 Design system and styling (`styles.css`)

`styles.css` is a self-contained "Apple-inspired" Java blue/amber design system organized into clearly labeled sections:

| Section | Contents |
| --- | --- |
| Typography primitives | CSS custom properties (colors, radii, shadows, spacing, type scale), resets, base element typography, utility helpers (`.sr-only`, `.hidden`, `.eyebrow`, `.section-title`) |
| Buttons | `.btn` variants (primary, secondary/light, ghost, outline-light), pill buttons (`.pill-btn`, `.pill-primary`, `.pill-ghost`), sizes (`btn-sm`, `btn-lg`), icon buttons |
| Navigation | Sticky/translucent top bar, brand lockup, section links, pill and primary actions, responsive collapse |
| Hero | Headline with `.hero-highlight`, rotating/floating visual composition (coffee and desk SVG illustrations, glow, code lab card, floating chips), hero stats |
| Bento features | Six-card bento grid with light, dark and berry ("amber") variants, icons, lists, share-sheet demo, install actions |
| Showcase (dark) | Dark "How it works" band with three step cards, numbered badges, preview button, and a metrics row |
| Toolkit | Two-column copy + four tool cards; push status chip |
| Library | Page hero, toolbar (search, sort), topic chips, mood chips, list header/status line, card grid, card states (due, done, snoozed), action buttons, empty state |
| FAQ | Native `<details>/<summary>` accordion styling with custom markers |
| Closing CTA + footer | CTA band with cup glyph, light buttons, multi-column footer |
| Modals + forms | Scrim + bottom-sheet/modal dialog (`.modal-sheet` with mobile handle), field labels, hints, inputs, selects, chips, inline validation errors, settings groups |
| In-app notifications + toast | Fixed bottom-right notification stack, alert cards with actions, toast pill |
| Scroll reveal | IntersectionObserver-driven `.reveal` transitions **gated on a JS-added class** so content is never left hidden if JS fails or is disabled |
| Animations | Keyframes for float, fade/slide, pulse, title/attention effects |
| Responsive | Breakpoints for tablet/mobile layouts, with an explicit `@media (min-width: 1025px)` desktop layout rule and mobile-first stacking |
| Java Edition | Hero code lab card, standalone `/save` and `/library` page layouts (page hero art, save grid, success panel, library page panel) |
| Reduced motion | `@media (prefers-reduced-motion: reduce)` disables animations/transitions |

Key visual tokens: Java blue accent `#007396` (hover `#0087b0`), Java orange/amber `#e76f00` (and a berry/amber ink `#b85c00` with soft `#fff1e2`), deep ink `#0b2236` with secondary inks `#4d6273`/`#7b8d9b`, light surfaces `#ffffff`/`#f2f8fb`/`#f4fafd`/`#f8fbfd`, success `#1a7f37`, warning `#8a5a00`, danger `#b42318`, pill radius `980px`, system UI font stack.

Accessibility features built into the CSS/markup: visible `:focus-visible` outlines, skip links, `aria-live` regions for stats/status/toasts/notifications, `aria-pressed` on toggle chips, `role="tablist"`/`role="tab"`/`aria-selected` on the code lab tabs, `role="dialog" aria-modal="true"` with labelled titles on both library modals, `role="alert"` on form errors, `.sr-only` labels for search/sort, and reduced-motion support.

The separate extension popup has its own compact `popup.css` (384 lines) using the same blue/amber palette and a fixed 372 px width.

### 4.3 Landing page (`/` → `index.html`, 428 lines)

The landing page is a long-form marketing/product page that also surfaces live app state. In order:

1. **Hero** (`section.hero`)
   - Eyebrow badge "Java Edition" + "Your Java developer reading library".
   - Headline "Save Java. / Remember it." with `.hero-highlight`; paragraph describing the calm Java library and just-in-time nudges.
   - Primary CTA "Save a Java link" → `/save`; ghost CTA "See how it works" → `#how-it-works`.
   - Live stats (`dl.hero-stats`): `#heroStatCount` (Java links saved), `#heroStatReminders` (reminders set) updated by `app.js` from the library, and a static "JVM warmed up — 100%".
   - Visual composition `#heroLab`: coffee illustration (`hero-java-coffee.svg`, fetchpriority high), an **interactive Java code lab** (`#javaDemo`) with:
     - file label `#javaDemoFile` (default `Hello.java`), Run button `#javaRunBtn` with label `#javaRunLabel`,
     - three tabs (`data-sample="hello"`, `"threads"`, `"spring"`): **Hello.java**, **Threads.java**, **Api.java** (the last shows a small Spring-style REST API example),
     - `<pre id="javaDemoCode">` showing the selected sample (`Hello.java` prints "Hello, LinkRet!"),
     - output line `#javaDemoOutput` showing "$ Press Run to compile & run".
     - Pressing Run plays a simulated compile/run sequence and prints output (pure client-side, no JVM in the browser).
   - Desk illustration (`hero-java-desk.svg`, lazy), floating chips "JDK 21 LTS" and "Spring Boot 3.5".
2. **Feature strip**: four inline highlights — one-click capture, smart timed alerts, digest bundling, built on Java 21 + Spring Boot.
3. **Features bento** (`#features`): "Everything Java-worthy, right on time." Six cards:
   - *Frictionless Java capture* — wide light card with an illustrative share-sheet demo (`Oracle docs → LinkRet · Saved · Core Java · 5 min`) and link to `/save`.
   - *Smart timed alerts* — dark card summarizing tonight/weekend/custom times, 5-minute snooze from the alert card, and automatic re-firing of reschedules.
   - *Digest bundling* — berry card; dynamic line `#digestSummary` is filled with the user's digest schedule from the profile; link to `/library?action=settings`.
   - *Coffee-break matching* — links to `/library?mood=5` ("I have 5 minutes").
   - *Sorted by Java topic* — link to `/library`.
   - *Java everywhere* — full-width card with `#installAppBtn` ("Install app", wired to the PWA install prompt when available) and "Install help" anchor to the FAQ.
4. **Dark showcase** (`#how-it-works`): "Three small steps. Zero tab chaos."
   - 01 *Save Java anything* (link `/save`), 02 *Choose when* (link `/library?action=settings`), 03 *Get nudged* with `#testAlertBtn` ("Preview an alert") that triggers a sample in-app notification/chime.
   - Metrics row: "One digest notification per scheduled study day", "Zero repeat nods for a reminder you already saw", "Snooze from the alert card — reschedules and fires again".
5. **Toolkit** (`#toolkit`): "Java on the backend. Java on the menu." Copy about the Spring Boot stack and Java-only taxonomy, actions ("Set up device alerts" → `/library?action=settings`, "Save a Java link" → `/save`), live `#toolkitPushChip` status line (push support/configured status), and four tool cards: *Java 21 + Spring Boot*, *Installable PWA*, *Share target*, *Web Push alerts*.
6. **FAQ** (`#faq`): seven native `<details>` items — (1) Is LinkRet only for Java links? (2) How do reminders work? (3) What is Digest and how is it different? (4) How do I enable alerts on my device? (5) Can I install LinkRet as an app? (6) Which Java sites and platforms work? (7) Where is my data stored? (Mentions PostgreSQL in production, H2 in local dev, custom categories/dismissed markers/SW cache on device.)
7. **Closing CTA band**: coffee cup glyph, "Start your Java reading list.", buttons "Save a Java link" and "Open your library".
8. **Footer**, `#notifStack`, `#toast`.

### 4.4 Save page (`/save` → `save.html`, 267 lines)

The dedicated capture page is both a normal page and the PWA **Web Share Target** destination (`/save?title=...&text=...&url=...`).

**Hero**: eyebrow "Save link · Capture a Java gem", title "Save a Java link worth returning to.", copy about background enrichment and nudges, three bullet points (instant capture with background enrichment; pick a Java topic or auto-classify; alert options), and the Java coffee illustration.

**Form card** (`#saveFormWrap`, form `#addForm` with `novalidate`):

| Field | Element | Behavior / limits |
| --- | --- | --- |
| URL (required) | `#urlInput` (`type="url"`, `autocomplete="url"`) | Hint: any public http/https link. Frontend validates; backend enforces max 2048 chars and http/https-only. |
| Note (optional) | `#noteInput` (`maxlength="500"`) | Free-text reason for saving. |
| Java topic | `#categoryPicker` (chips) + `#newCategoryInline` (`maxlength="40"`) + `#useNewCategoryBtn` + `#categoryHint` | Default chips: General, Core Java, Spring Boot, JVM Internals, Concurrency, Java 21, Testing + saved custom topics. Inline "Use" creates/selects a new custom topic, persisted in `localStorage` (`linkret.categories.v1`). |
| Quick reminder chips | `#quickTimerChips` (8 toggle buttons) | **No alert**, **30 min**, **1 hr**, **2 hr**, **Tomorrow 9 AM**, **Tonight 8 PM**, **This weekend**, **Digest** (default No alert, `aria-pressed`). |
| Custom timer | `#customTimerValue` (`type=number`, min 1, max 10080) + `#customTimerUnit` (`minutes` / `hours`) | Relative delay from now; entering a value auto-applies a custom reminder (JS rejects delays over 30 days with the toast "Max 30 days." and requires at least 1 minute on submit). |
| Exact date & time | `#remindAtInput` (`datetime-local`) | One-off absolute reminder in the user's local timezone; choosing it switches to exact mode. |
| Preview | `#remindPreview` (`aria-live="polite"`) | Human-readable summary of the selected reminder (e.g., "No alert — saved to your Java library." plus computed time/preview in the user's locale). |
| Error | `#addError` (`role="alert"`, hidden) | Inline validation/server error message. |
| Actions | "Open library" link + `#saveBtn` submit | Save posts JSON to `POST /api/links`; button shows busy state while saving. |

**Success panel** (`#saveSuccess`, hidden until save completes, `role="status"`): check badge, "Saved to your Java library", title `#saveSuccessTitle`, meta line `#saveSuccessMeta` (chosen topic — or "Auto Java topic" for `General` — plus "reminder set", "bundled into your next digest" or "saved for later"), URL line `#saveSuccessUrl`, **Open my library** (`#saveLibraryLink`, repointed to `/library?link=<created id>` when an id is returned), and **Save another link** (`#saveAnotherBtn`, resets the form/prefill and returns to the form). A toast also reports "Link saved with reminder." or "Link saved.".

**Aside**:
- **Java starter links** (`.js-fill-link` buttons with `data-url`, `data-note`, `data-category`): Oracle Java Tutorials (Core Java), Spring Guides (Spring Boot), JEP 444: Virtual Threads (Concurrency), JEP 441: Pattern Matching for switch (Java 21). Clicking fills URL, note and topic (and resets reminder state) for quick demos.
- **Your shelf** card: `#saveShelfCount` (Java links saved), `#saveShelfReminders` (reminders set), `#saveDigestNote` (digest schedule summary or fallback text), and a link to `/library?action=settings`.

**Share-target / query prefill**: on load, `app.js` reads query parameters (`url`, `text`, `title`) to prefill the URL (extracting a URL from `text`/`title` when `url` is absent) and note; if a URL is prefilled it selects the 1-hour quick timer by default. This is how Android/Chrome share-sheet shares and the `manifest.json` share target land in the form.

**Request payload**: the form sends `{ url, topicTag }`, plus `userNote` when non-empty, plus the reminder mapping: "Tonight 8 PM"/"This weekend"/"Digest" → `alertPreset` = `TONIGHT` / `WEEKEND` / `DIGEST`; quick timers (30 min, 1 hr, 2 hr), "Tomorrow 9 AM" (tomorrow at 09:00 local time), custom timers and the exact datetime picker → `alertPreset: "CUSTOM"` with `remindAt` as an ISO-8601 string (the UI rejects past times). "No alert" omits both fields. The frontend does not send `estDurationMins`; duration comes from enrichment or the default. Client-side validation rejects empty/non-http(s) URLs and URLs over 2,048 characters before the request is sent, and disables `#saveBtn` with "Saving…" while the request is in flight.

### 4.5 Library page (`/library` → `library.html`, 339 lines)

**Hero** (`page-hero--library`): eyebrow "Your shelf · Saved Java links", title "Your Java library.", sub copy about filtering/opening/snoozing/finishing, primary "Save a Java link" → `/save`, and ghost button **Digest settings** (`#settingsBtn`) that opens the settings modal.

**Library panel** (`#library`):

- Section header "Your library / Saved links", a live count `#viewMeta` ("N Java links saved") and icon button `#refreshBtn` (manual reload with toast on failure).
- **Toolbar**: search box `#searchInput` (placeholder "Search titles, notes, links, Java topics…", sr-only label) and sort select `#sortSelect` with five options: `newest` (Newest first, default), `oldest` (Oldest first), `shortest` (Shortest first), `longest` (Longest first), `reminder` (Reminder soonest).
- **Topic chips** (`#categoryChips`, `role="group"`): an "All" chip (`data-category="__all__"`, `aria-pressed`) rendered dynamically with the topic list plus a `+ Topic` add button. Clicking `+ Topic` toggles `#newCategoryRow` — a text input (`maxlength=40`, placeholder "Topic name, e.g. JVM Internals") with **Add** (`#saveCategoryBtn`) and **Cancel** (`#cancelCategoryBtn`). New topics are added to the chip list, persisted in `localStorage`, and selected as the filter.
- **Mood / duration filter** (`#moodChips`, label "I have time for"): `Anything` (`all`), `≤ 5 min`, `≤ 15 min`, `≤ 30 min`; selecting one filters to links whose `estDurationMins` is at most the value (links with unknown/invalid duration remain visible).
- **List header**: `#listTitle` ("All links" or the selected topic name) and live `#statusLine` ("Loading…", "Showing N of M links.", "Showing all N links.", "No links match your filters.", "No links saved yet.", or "Could not load links.").

**Link cards** (`#cards`, `role="list"`, rendered by `app.js`):

Each `.link-card` (`role="listitem"`, `data-id`) contains:

- **Thumbnail** (`img.card-thumb`, lazy, async decode) when a safe http(s) `thumbnailUrl` exists; otherwise a styled placeholder showing the platform icon and topic (`.card-thumb-placeholder.platform-*`). If the image fails to load, an `error` listener swaps in the placeholder.
- **Badges row**: platform badge (`YouTube`, `Instagram`, `Web`), topic badge, duration badge (formatted minutes/hours), and alert badge (formatted reminder date, or `Digest`).
- **Title** (anchor to the URL in a new tab with `rel="noopener noreferrer"`): `title || userNote || domain || "Saved link"`.
- **Domain**, optional note paragraph, and reminder line ("Reminder · <formatted local date>" or "Included in your digest").
- **Actions row** (`card-actions`): **Open** (new tab), **Edit** (opens edit modal), **Snooze** (one day: `PATCH /api/links/{id}/snooze?days=1`, toast "Snoozed for 1 day."), **Done** (`PATCH /api/links/{id}/done`, toast "Marked as done."), **Delete** (`DELETE /api/links/{id}` after a `window.confirm('Delete this link? This cannot be undone.')`, toast "Link deleted."). Action buttons disable while the request runs; errors show as an error toast.

**Empty state** (`#emptyState`): illustration, heading, body and actions adapt to the situation:
- *Library empty*: "Your library is empty" / "Save your first Java doc, guide, talk or repo worth remembering." / **Save a Java link** button, no clear-filters button.
- *Filters match nothing*: "No Java links match" / "Try a different search, Java topic, or reading-time filter." / **Save a Java link** plus **Clear filters** (`#clearFiltersBtn`, resets topic, search, mood and sort-dependent filters and re-renders).

**Edit modal** (`#editModal`, `role="dialog" aria-modal="true"`): scrim + sheet with mobile handle, close button, context line `#editContext` (the link's title/domain), and form `#editForm`:
- Note (`#editNoteInput`, max 500).
- Java topic (`#editCategoryInput`, max 100, with a `<datalist id="categoryOptions">` populated from known topics; blank normalizes to `General`).
- Reminder select (`#editReminderSelect`): `keep` (Keep current reminder, default), `none` (No reminder), `tomorrow` (Tomorrow 9 AM), `tonight` (Tonight 8 PM), `weekend` (This weekend), `digest` (Next digest (bundled)), `custom` (Exact date & time). Choosing `custom` reveals `#editRemindAtInput` (`datetime-local`).
- `#editError`, Cancel, and "Save changes" (`#saveEditBtn`).
- Submit builds `{ userNote, topicTag }` and adds: `clearReminder: true` for `none`; `alertPreset: "TONIGHT" | "WEEKEND" | "DIGEST"` for those options; `alertPreset: "CUSTOM"` + `remindAt` for `tomorrow` (tomorrow 09:00 local) or `custom` (validated future datetime). `keep` sends only note/topic. Sends `PATCH /api/links/{id}`, closes, toasts "Link updated.", and reloads the library.

**Settings modal** (`#settingsModal`, "Digest & notifications"): scrim + sheet, close button, form `#settingsForm`:
- *Digest schedule*: time input `#digestTimeInput` (required, hint "When your bundled digest arrives on scheduled days."), text input `#digestDaysInput` (required, placeholder "SUN or MON,WED,FRI or DAILY", datalist suggestions `DAILY`, `SUN`, `MON,WED,FRI`, `SAT,SUN`; hint "Comma-separated day codes (MON–SUN) or DAILY."), text input `#timezoneInput` (IANA timezone, e.g. `Asia/Kolkata`; datalist populated from `Intl.supportedValuesOf('timeZone')` with a fallback list).
- *Notifications*: live `#pushStatus` line, **Enable alerts on this device** (`#enablePushBtn`), **Preview alert** (`#previewAlertBtn`, fires the same synthetic test alert/chime as `#testAlertBtn`), and hint "Web Push requires browser permission. In-app alerts work whenever LinkRet is open."
- `#settingsError`, Cancel, "Save settings" (`#saveSettingsBtn`).
- Opening the modal loads fresh profile values (`GET /api/profile`) and refreshes push UI. Save validates the three fields client-side (time `HH:MM`, days non-empty, timezone non-empty), sends `PUT /api/profile` with `{ digestTime: "HH:MM", digestDays, timezone }`, closes, updates the digest summary, and toasts "Settings saved."; server errors display in `#settingsError`.

### 4.6 Shared frontend runtime (`app.js`, 2,094 lines)

`app.js` is a single IIFE containing the whole client runtime. It reads `const PAGE = document.body.dataset.page || 'home'` and attaches only the event listeners relevant to elements present on the current page.

**Constants and state**

- `CATEGORIES_KEY = 'linkret.categories.v1'`, `FIRED_ALERTS_KEY = 'linkret.firedAlerts.v1'`.
- `DEFAULT_CATEGORIES = ['Core Java', 'Spring Boot', 'JVM Internals', 'Concurrency', 'Java 21', 'Testing']`; `General` is the default save topic and fallback.
- `ALERT_TITLE = "🔔 Reminder Due! - LinkRet"`; `MAX_ALERT_AGE_MS = 14 days`.
- `state` holds `links`, `grouped`, `categories`, `selectedCategory`, `searchQuery`, `sortBy`, `maxMinsFilter`, `selectedCategoryForSave`, `remindAt`, `remindMode` (`none | quick | custom | datetime | preset`), `remindPreset`, `notifiedKeys`, `activeAlertCount`, profile, push config and other UI flags.

**API helper**

`api(path, opts)` prefixes `window.LINKRET_API_BASE` (from `config.js`), forces JSON `Content-Type` when a body is present, uses `credentials: 'same-origin'`, reads the response as text and parses JSON. Failure modes are normalized:
- Network failure → "Cannot reach the LinkRet backend…" hint mentioning `config.js`.
- HTTP error → uses `data.message` (the backend `ErrorResponse` contract) or a short text body, otherwise "Error <status>".
- HTML response where JSON was expected (e.g., a misconfigured 404 page) → clear message that the server returned a web page instead of API data.

**Data loading and grouping**

- `loadLinks({ silent, manual })` calls `GET /api/links/library`, flattens the grouped map into `state.links`, merges backend group keys into the local category list, re-renders chips/picker/cards, and runs `checkDueAlerts()`. A sequence counter discards stale overlapping responses. Silent refreshes (polling, post-save) do not show loading/error chrome; manual refresh errors show error toasts; a failed initial load shows an inline alert and hides the empty state.
- `getVisible()` applies the client-side pipeline: case-insensitive topic match via normalized key → search over title, note, URL, topic, platform and domain → duration cap → sort. Sort keys: `newest`/`oldest` by `createdAt`; `shortest`/`longest` by `estDurationMins` (unknown durations sort last); `reminder` by soonest `remindAt` with no-reminder links last and newest-first tiebreak.
- `renderLinks(force)` computes the list title, `#viewMeta`, `#statusLine`, an empty-state variant, and avoids DOM churn by comparing a JSON signature of visible fields + filter state (`state.lastRenderSig`). Cards are built as HTML strings with `escHtml()` on every dynamic value and `safeHttpUrl()` on every URL to prevent XSS and `javascript:` links. `updateHeroStats()` keeps `#heroStatCount`, `#heroStatReminders`, `#saveShelfCount`, `#saveShelfReminders` in sync from any page.
- `loadProfile()` fetches `GET /api/profile` and renders `#digestSummary` on the landing page and `#saveDigestNote` on the save page via `digestScheduleLabel`/`timeLabel`/`daysLabel` (e.g., ASCII day codes, "DAILY", digest time).

**Categories**

- `normCat` trims/collapses whitespace; category keys compare case-insensitively while preserving display casing.
- Custom topics are stored in `localStorage['linkret.categories.v1']` (best-effort try/catch), merged with default categories and topic keys returned by the backend library (`setCatsFromSources`). Adding a topic from the save form, library add row, inline save input, or edit modal updates both chips and local storage.
- Two renderers: `renderCatChips()` (library filter chips) and `renderCatPicker()` (save-page topic picker), both signature-gated to avoid unnecessary DOM rewrites.

**Reminder picker state machine (save page)**

- `setNoAlert()` clears `remindAt`/preset/mode, resets custom and datetime inputs, deselects chips, and updates the preview.
- `setQuickTimer(minutes)` (30/60/120 etc.) sets `remindAt = now + minutes` as ISO, mode `quick`, mirrors the computed value into `#remindAtInput`, highlights the chip.
- `setTomorrowMorning()` computes tomorrow 09:00 local (mode `quick`, chip `tomorrow`).
- `setPresetReminder('TONIGHT' | 'WEEKEND' | 'DIGEST')` stores mode `preset`, clears relative/exact inputs; preview text computes the upcoming time for tonight (today/next 20:00) or weekend (Saturday 10:00) in the browser's locale.
- `applyCustomTimerAuto()` converts `#customTimerValue` + unit (`minutes`/`hours`) to `now + mins`, rejects inputs over 30 days with the toast "Max 30 days."; on submission the form rejects invalid/empty custom timers with "Custom timer must be between 1 minute and 30 days."
- `applyDateTimePicker()` parses `#remindAtInput` local datetime, sets mode `datetime`; submit rejects invalid or past times (>1 minute tolerance).
- `updateRemindPreview()` writes a human-readable preview into `#remindPreview` for each mode.
- Load-time prefill from share links selects the 60-minute quick timer when a URL was prefilled (`setQuickTimer(60)`).

**Modals**

`openModal(id, focusSelector)` / `closeModal(id)` handle `hidden`, `aria-hidden`, body scroll locking, initial focus, focus restoration and Escape/scrim/`[data-close]` closing; `trapFocus` implements a Tab focus loop inside the open dialog. Edit and settings forms reset their inline error regions on open/submit.

**In-app alerts, sound and title flash**

- `loadFiredAlertKeys()` / `persistFiredAlertKeys()` maintain a capped (500) array of alert keys in `localStorage`, pruning entries older than 14 days.
- `alertKey(link)` is `id + '|' + remindAt`, so snoozing/rescheduling creates a new key and allows the new time to fire while preventing duplicate cards for the same due time.
- `checkDueAlerts()` runs every 5 seconds (plus on refresh and tab visibility) over `state.links`; for each `ACTIVE` link with `remindAt <= now` and no fired key, it records the key and calls `showNotifCard(link)`.
- `showNotifCard(link)` prepends a `.notif-card.notif-active` element to `#notifStack` (`role="alert"`): "Reminder due" header/dot, title, topic, and three actions — **Open Link** (safe http(s) URL, new tab, `noopener noreferrer`, removes card), **Snooze 5m** (`PATCH /api/links/{id}/remind` with `remindAt = now + 5 min`; clears the fired key so the new time can fire; optimistic local update if the request fails; re-renders the library; toast "Snoozed for 5 minutes."), **Dismiss**. Cards auto-remove after 30 seconds. `state.activeAlertCount` tracks visible cards.
- Alarm: `playChime()` uses Web Audio to play two short sine tones (880 Hz then 1046.5 Hz, peak gain 0.22, exponential decay). `startAlarm()` plays it immediately and repeats every 2.5 s while any alert card is active, and starts title flashing between the base title and `🔔 Reminder Due! - LinkRet` every 900 ms. `stopAlarm()` stops the interval/flash when the last card is removed. `unlockAudio()` resumes the AudioContext on the first user click to satisfy autoplay policies.
- `triggerTestAlert()` (used by landing "Preview an alert", settings "Preview alert") shows a synthetic "Test reminder — this is what an alert looks like" card (id `test-<timestamp>`, General, 5 min) and starts the alarm; toast "Test alert shown.".

**Editing, card actions and settings**

- `openEditModal(link)` fills note/category/reminder controls (`keep` default, hides custom date input unless `custom`), stores `state.editingLinkId`, and opens `#editModal`. `handleEditReminderChange()` toggles `#editCustomRemindWrap`.
- `handleCardAction(btn)` dispatches edit/snooze (1 day)/done/delete with confirmation, toasts, disabled buttons, and a library reload.
- `populateTimezoneOptions()` fills the timezone datalist from `Intl.supportedValuesOf('timeZone')` with a static fallback; `loadProfileIntoSettings()` fills the settings form (digest time trimmed to `HH:MM`, days, timezone fallback to the browser timezone); `saveSettings()` validates and saves; `openSettings()` opens the modal and refreshes profile + push UI.

**Web Push enablement**

- `refreshPushUi()` computes a status string and toolkit chip text from browser support (`serviceWorker`, `PushManager`, `Notification`), cached `GET /api/profile/push-config` (`{ vapidPublicKey, configured }`), `Notification.permission`, and the existing `PushSubscription`. It handles: unsupported browser; permission denied; permission granted + active subscription + server configured → "Device alerts are on for this browser."; server not configured → in-app reminders still work; permission granted without subscription → prompt to finish subscribing; default off.
- `enablePush()` guards against concurrent clicks, fetches fresh push config, refuses when VAPID keys are missing or permission is denied, requests permission if needed, registers `/sw.js` (or `/sw.js?apiBase=...` when cross-origin) if necessary, waits for `navigator.serviceWorker.ready` with an 8-second timeout, reuses an existing subscription or subscribes with `userVisibleOnly: true` and the VAPID public key converted from base64url (`urlBase64ToUint8Array`), then uploads `{ pushSubscriptionJson: JSON.stringify(subscription) }` to `POST /api/profile/push-subscription`, refreshes UI, and toasts "Device alerts enabled on this browser.". Button state is restored in `finally`.
- `handleToolkitPush()` (landing push chip) fetches config; if unconfigured it opens settings and toasts that in-app alerts work but device alerts need server VAPID keys; otherwise it calls `enablePush()`.

**PWA install**

- `setupInstallPrompt()` captures `beforeinstallprompt` (preventDefault, store deferred prompt) and clears it on `appinstalled` with toast "LinkRet was installed."
- `handleInstallClick()` (landing `#installAppBtn`) calls `prompt()` when a deferred prompt exists and toasts based on `userChoice.outcome`; otherwise shows platform guidance — iOS Safari: "Tap Share, then choose Add to Home Screen to install LinkRet."; everyone else: open the browser menu and choose "Install app" / "Add to Home Screen".

**Service worker registration**

`registerServiceWorker()` registers `/sw.js` (appending `?apiBase=<encoded LINKRET_API_BASE>` when the API is cross-origin), stores the registration in `state.swRegistration`, and calls `refreshPushUi()`. Registration failures are logged as warnings and never break the page.

**Share target and deep-link parameters**

- `handleShareParams()`: reads `url`, `text`, `title` from the query string. It prefers `url`, falls back to `text`, extracts the first `https?://\S+` match, and if the link lands on a non-save page it redirects to `/save?url=...&title=...`. On `/save` it opens the add form with `{ url, note: title }` (only when the title differs from the URL), toasts "Shared link loaded — choose a reminder or save it.", and cleans the query string with `history.replaceState`. Returns `true` when handled so action params are skipped.
- `handleActionParams()`: supports `?action=new` (routes to `/save` or opens the add form), `?action=settings` (opens the settings modal on `/library`, otherwise redirects to `/library?action=settings`), `?mood=<positive number>` (redirects to `/library?mood=…` from other pages, or on the library sets the duration filter, clears topic/search, updates chips, re-renders and toasts "Showing Java links up to N minutes."), and `?link=<id>` (redirects to `/library?link=…`; on the library reloads silently, finds the card using `CSS.escape`, scrolls it into view smoothly unless reduced motion, adds a `.flash` highlight for 2.2 s). Transient query parameters are removed afterward via `clearTransientQuery()`.

**Hero Java lab and save-page decorators**

- `setupJavaLab()` binds the three sample tabs (`hello`, `threads`, `spring`), swaps `#javaDemoFile` and syntax-highlighted code HTML, resets the output line, and binds `#javaRunBtn`. `runJavaSample()` simulates compilation/run with staggered timers (`javaLabTimers`), disables the button ("Running…"), and prints sample output lines: Hello → `Hello, LinkRet!` and `JVM: OpenJDK 21 · virtual threads ready`; Threads (virtual thread executor) → `Reading link 1..3` and `3 virtual threads · zero platform threads blocked`; Api (a snippet of `LinkController`) → `GET /api/links/library → 200 OK`, a sample grouped JSON map, and `Spring Boot 3.5 · Java 21 LTS`. Switching tabs clears pending timers.
- `fillSaveExample(btn)` fills `#urlInput`, `#noteInput`, selects the topic in the picker, resets the reminder state, and focuses the note/URL field (used by the four starter links).
- `resetSaveForAnother()` resets the save form and shows `#saveFormWrap` again after a successful save.
- `scrollToSection()` and smooth scrolling respect `prefers-reduced-motion`.

**Toasts, reveal and init order**

- `showToast(msg, isError)` displays `#toast` with optional `.error` styling and auto-hides after 3.2 s.
- Scroll reveal is driven by IntersectionObserver only after `document.documentElement.classList.add('js-ready')`, so content is visible without JS. `setupScroll()` handles navigation/scroll state.
- `init()` adds `js-ready`, initializes `aria-hidden` on modals, loads persisted categories and fired alert keys, binds events, sets up scroll/reveal/Java lab, renders initial chips/picker/mood UI, sets up the install prompt, registers the service worker, loads the profile, refreshes push UI, loads links, processes share/action params, runs `checkDueAlerts()`, and starts the 5-second due-check interval, the 60-second visible-tab silent library refresh, and the `visibilitychange` refresh handler (due check + silent reload + push UI refresh).

### 4.7 UI states, responsiveness and accessibility

- **Loading**: library shows "Loading…" in the status line until the first fetch resolves; save/edit/settings/push buttons show disabled busy labels ("Saving…", "Enabling…", "Running…"); toast/status lines use `aria-live`.
- **Empty**: two distinct empty states on the library (fresh library vs. no filter matches) and placeholder copy in the hero stats (`0`).
- **Error**: inline form errors (`#addError`, `#editError`, `#settingsError`, `#editCustomRemindWrap` validation, save-form field errors), inline library load failure message, error toasts for actions, network diagnostics from `api()`, and push-status text for unsupported/blocked/unconfigured states.
- **Success**: save success panel with next actions, success toasts for save/edit/delete/done/snooze/settings/push/install/test alert, and the digest summary update.
- **Responsive**: mobile-first CSS with breakpoints, safe-area viewport (`viewport-fit=cover`), modal sheets with mobile drag handle, wrapping chip rows, grid collapsing on narrow screens. Live checks included a 390×844 mobile viewport with **zero horizontal overflow** on all three pages, and desktop checks with all interactions working.
- **Accessibility**: skip links, semantic landmarks (`header`, `main`, `footer`, `nav`, `section` labels), labelled form fields, sr-only labels, `aria-pressed` on chips, `role="tablist"/"tab"` + `aria-selected` on code-lab tabs, modal `role="dialog" aria-modal="true"` + focus trap + Escape close + focus restore, `role="alert"` errors, `aria-live` statuses, `:focus-visible` outlines, reduced-motion media query, external links with `rel="noopener noreferrer"`.
- **Security in the client**: all server/HTML dynamic strings pass through `escHtml`, all user-clickable URLs through `safeHttpUrl` (http/https only), external new-tab links use `noopener noreferrer`, and no inline scripts or inline event handlers exist (strict CSP compliant).

---

## 5. Progressive Web App, Service Worker, and Manifest

### 5.1 Web App Manifest (`static/manifest.json`)

| Key | Value |
| --- | --- |
| `id` / `start_url` / `scope` | `/` / `/` / `/` |
| `name` / `short_name` | "LinkRet.java — Save Java. Remember it." / "LinkRet" |
| `description` | "Your Java developer reading library with smart reminders. Save Java docs, Spring guides, JVM deep dives and talks, choose when it matters, and get a quiet nudge." |
| `lang` / `dir` | `en` / `ltr` |
| `display` / `display_override` | `standalone` / `["standalone", "minimal-ui"]` |
| `orientation` | `any` |
| `background_color` / `theme_color` | `#f4fafd` / `#007396` |
| `categories` | `productivity`, `education`, `utilities` |
| Icons | `/icons/icon-192.png` (192, `any`), `/icons/icon-512.png` (512, `any`), `/icons/icon-maskable-512.png` (512, `maskable`) |
| Shortcuts | "Save a Java link" → `/save`; "Saved library" → `/library`; "Digest settings" → `/library?action=settings` (each with the 192 px icon) |
| Share target | `action: "/save"`, `method: "GET"`, `enctype: "application/x-www-form-urlencoded"`, params `title → title`, `text → text`, `url → url` |

Static assets shipped with the PWA: `favicon-32.png`, `og-image.png` (1200×630 social preview referenced by Open Graph/Twitter meta), `icons/icon-192.png`, `icons/icon-512.png`, `icons/icon-maskable-512.png`, `icons/apple-touch-icon.png`, `images/hero-java-coffee.svg`, `images/hero-java-desk.svg`.

### 5.2 Service worker (`static/sw.js`, 239 lines)

**Cache configuration**

- Cache name: `linkret-shell-v7` (`CACHE_VERSION`). Old caches are deleted on activate.
- Optional cross-origin API base: read from the service worker's own script URL query string `?apiBase=...` (only `http:`/`https:` accepted; normalized to `origin + pathname` without trailing slashes). `app.js` passes `window.LINKRET_API_BASE` when registering the worker. Used by `pushsubscriptionchange` to call `/api/profile/...`.
- **Precache list** (`PRECACHE_URLS`): `/`, `/index.html`, `/save`, `/save.html`, `/library`, `/library.html`, `/config.js`, `/styles.css`, `/app.js`, `/manifest.json`, `/favicon-32.png`, `/og-image.png`, `/images/hero-java-coffee.svg`, `/images/hero-java-desk.svg`, `/icons/icon-192.png`, `/icons/icon-512.png`, `/icons/icon-maskable-512.png`, `/icons/apple-touch-icon.png`.

**Lifecycle**

- `install`: opens the cache, `cache.addAll(PRECACHE_URLS)` (best-effort — a missing asset does not abort install), then `self.skipWaiting()` so the new worker takes over promptly.
- `activate`: deletes every cache whose name is not `CACHE_VERSION`, then `clients.claim()`.
- `message`: handles `{ type: 'SKIP_WAITING' }` by calling `self.skipWaiting()`.

**Fetch strategy**

- Only `GET` requests; requests to other origins, `/api/*` and `/h2-console*` are never intercepted.
- **Navigations** (`request.mode === 'navigate'`): network-first. Successful network responses are cloned and stored under the request path (`/` maps to `/index.html`). On network failure: direct `cache.match(path, { ignoreSearch: true })`, then path-prefix fallbacks (`/save*` → `/save.html`, `/library*` → `/library.html`), then `/index.html` or `/`, and finally an empty `503 Offline` response.
- **Static assets** (`isCacheableAsset`: extension regex `css|js|png|jpg|jpeg|webp|svg|ico|json|woff2?`, plus `/` and `/index.html`): stale-while-revalidate. If cached, the cached response is returned immediately while a background fetch refreshes the cache entry (via `event.waitUntil`); otherwise the network response is returned and cached, with an empty `504 Offline` fallback.

**Push handling**

- `push`: parses `event.data` as JSON (`{title, body, data}`), falling back to text payload on parse errors. Resolves title (default "LinkRet reminder"), body (default "You have a saved link to revisit."), target (`data.url || url || data.linkUrl || '/'`) converted to an absolute URL within the registration scope, and a notification tag (`payload.tag || 'linkret-' + (data.linkId || data.type || Date.now())`). Calls `registration.showNotification(title, { body, icon: '/icons/icon-192.png', badge: '/favicon-32.png', data: { ...data, url: absoluteTarget }, tag, renotify: true, actions: [{ action: 'open', title: 'Open LinkRet' }] })`.
- `notificationclick`: closes the notification, computes the target URL, searches all window clients (`includeUncontrolled: true`) for one inside the app scope; if found, focuses it and navigates it to the target URL (try/catch), otherwise calls `clients.openWindow(targetUrl)`.
- `pushsubscriptionchange`: re-fetches `/api/profile/push-config`; if push is configured, subscribes with the old subscription's `applicationServerKey` (or the configured VAPID key converted from base64url via `urlBase64ToUint8Array`), then uploads the new subscription with `POST /api/profile/push-subscription` (`{ pushSubscriptionJson: JSON.stringify(subscription) }`). Failures are swallowed (best effort; the user can re-enable alerts in Settings).

**Notes and constraints**

- Service workers, install prompts and Web Push require HTTPS (or `localhost`); Azure serves HTTPS-only.
- Cached shell pages work offline, but API calls still need connectivity; the client shows its clear "Cannot reach the LinkRet backend…" message when offline.
- Bump `CACHE_VERSION` (`linkret-shell-v7`) when changing precached assets to guarantee cache invalidation; otherwise stale-while-revalidate and network-first navigation refresh automatically.
- The backend's CSP `worker-src 'self'` permits `/sw.js`.

---

## 6. Detailed Backend

The backend is a single Spring Boot 3.5.16 application (`com.linkret:linkret:0.1.0-SNAPSHOT`) on Java 21, ~2,600 lines of Java across 29 source files. It serves the REST API (`/api/**`), the PWA static assets and page routes, an async enrichment pipeline, a 30-second alert/digest scheduler, and an in-house Web Push sender.

### 6.1 Package layout and entry point

```text
com.linkret
├── LinkRetApplication            @SpringBootApplication @EnableAsync @EnableScheduling
├── config
│   ├── AsyncConfig               enrichmentExecutor thread pool
│   ├── SecurityHeadersFilter     CSP + baseline security headers on every response
│   └── WebConfig                 CORS rules for /api/**
├── controller
│   ├── HealthController          GET /api/health
│   ├── LinkController            /api/links CRUD + due/mood/library/remind/snooze/done
│   ├── ProfileController         /api/profile + push subscription/config
│   ├── PageController            forwards /save and /library to static HTML
│   ├── GlobalExceptionHandler    uniform JSON error responses
│   └── dto                       CreateLinkRequest, UpdateLinkRequest, UpdateProfileRequest,
│                                 PushSubscriptionRequest, ErrorResponse (records)
├── model                         Link, Alert, UserProfile (JPA entities); LinkStatus, AlertType
├── repository                    LinkRepository, AlertRepository, UserProfileRepository
├── scheduler
│   └── AlertScheduler            @Scheduled(fixedRate = 30000) time-based + digest dispatch
└── service
    ├── LinkService               link business logic, reminder presets, grouping
    ├── ProfileService            default profile, digest settings, push subscription storage
    ├── EnrichmentService         @Async Jsoup scrape + Gemini classification + SSRF guard
    ├── LinkEnrichmentWriter      isolated short transaction applying enrichment fields
    ├── PushNotificationService   VAPID JWT + RFC 8291/8188 aes128gcm encryption + HTTP POST
    └── ResourceNotFoundException 404-mapped runtime exception
```

`LinkRetApplication` enables asynchronous execution (`@EnableAsync`) and scheduling (`@EnableScheduling`) alongside component scanning and Spring Boot auto-configuration.

### 6.2 Cross-cutting configuration

**`AsyncConfig`** defines the `enrichmentExecutor` bean (`ThreadPoolTaskExecutor`): core pool 2, max pool 4, queue capacity 100, thread prefix `enrichment-`, `waitForTasksToCompleteOnShutdown = true`, `awaitTerminationSeconds = 10`.

**`WebConfig`** registers CORS for `/api/**` with allowed origin patterns:
- `http://localhost:*`, `http://127.0.0.1:*` (local static hosting/extension development),
- `chrome-extension://*` (the MV3 extension popup),
- plus any comma-separated patterns from `linkret.cors.allowed-origins` (`APP_CORS_ORIGINS`).

Allowed methods: `GET, POST, PUT, PATCH, DELETE, OPTIONS`; allowed headers: `*`; max age: 3600 seconds. Same-origin hosting needs no CORS configuration.

**`SecurityHeadersFilter`** (`OncePerRequestFilter`) adds these headers to every response:

| Header | Value |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `SAMEORIGIN` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `Content-Security-Policy` | `default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'` |

The CSP is omitted only for `/h2-console*` paths (the H2 console, enabled only in the `local` profile, relies on inline scripts). The strict `script-src 'self'` explains why the frontend contains no inline scripts or inline event handlers; `img-src ... https:` allows external preview thumbnails; `style-src 'unsafe-inline'` allows dynamic inline style usage.

**`PageController`** maps `/save`, `/save/` → `forward:/save.html` and `/library`, `/library/` → `forward:/library.html`, so clean URLs work on any host without rewrite rules. `/` and static assets are served by Spring Boot's default static resource handling from `classpath:/static/`.

### 6.3 Domain model and persistence

The JPA entities use UUID primary keys (`GenerationType.UUID`), explicit `@Column` mappings, Lombok getters/setters/builders, `@PrePersist` defaults, and denormalized `userId` UUID columns instead of JPA relationships. `spring.jpa.open-in-view=false`, `spring.jpa.show-sql=false`. Schema management is Hibernate `ddl-auto` (`update` by default and in Azure; `create-drop` in local H2 memory); `spring.sql.init.mode=never` disables automatic `schema.sql` execution.

- **`Link`** (`links` table, `@DynamicUpdate`): fields `id`, `userId`, `url` (TEXT, non-null), `platform` (default `web`), `title` (≤500), `thumbnailUrl` (TEXT), `userNote` (TEXT), `topicTag` (≤100, default `General`), `estDurationMins` (default 5), `status` (`ACTIVE` default; enum `ACTIVE, SNOOZED, DONE, ARCHIVED`), `remindAt` (Instant, nullable), `alertPreset` (≤20, default `NONE`), `snoozeCount` (default 0), `createdAt` (set on persist). Four indexes: `(status, remind_at)`, `(status, est_duration_mins)`, `(user_id, status)`, `(created_at)`.
- **`Alert`** (`alerts` table): `id`, `userId`, `linkIdsJson` (TEXT, default `[]`), `alertType` (`TIME_BASED` or `DIGEST`), `scheduledFor` (non-null Instant), `sentAt` (nullable Instant), `openedAt` (nullable Instant). Two indexes: `(sent_at, scheduled_for)` and `(user_id, alert_type, scheduled_for)`.
- **`UserProfile`** (`user_profiles` table): `id`, `email` (unique, non-null, ≤255), `pushSubscriptionJson` (TEXT), `digestTime` (LocalTime, default 20:00), `digestDays` (≤64, default `SUN`), `timezone` (≤64, default `Asia/Kolkata`), `createdAt`. `@PrePersist` fills defaults when null/blank.

Repositories:

- `LinkRepository`: `findByStatusAndRemindAtLessThanEqualOrderByRemindAtAsc`, `findByStatusAndEstDurationMinsLessThanEqualOrderByCreatedAtDesc`, `findByStatusOrderByCreatedAtDesc`, `findByStatusNotOrderByCreatedAtDesc`, `findByUserIdAndStatus`, `findByUserIdAndStatusAndRemindAtIsNullOrderByCreatedAtDesc` (plus standard JPA CRUD).
- `AlertRepository`: `findBySentAtIsNullAndScheduledForLessThanEqual`, `findByUserIdAndAlertTypeOrderByScheduledForDesc`, `findByUserIdAndAlertType`, `existsByUserIdAndAlertTypeAndScheduledFor`.
- `UserProfileRepository`: `findByEmail` (plus JPA CRUD).

The reference PostgreSQL schema (`src/main/resources/schema.sql`) mirrors the tables/indexes with `pgcrypto` UUID defaults and CHECK constraints, but it is **not executed automatically** and is slightly behind the entities (for example it has no `alert_preset` column, and `est_duration_mins` allows `>= 0` while normal writes default to 5). Hibernate DDL is the effective schema manager. Section 8 contains the full field tables.

### 6.4 DTOs and validation

All API boundaries use Java records:

| Record | Fields | Notes |
| --- | --- | --- |
| `CreateLinkRequest` | `String url`, `String userNote`, `String alertPreset`, `Instant remindAt`, `String topicTag`, `Integer estDurationMins` | Extra/unknown JSON fields are ignored by Jackson defaults. Validation is manual in `LinkService`. |
| `UpdateLinkRequest` | `String userNote`, `String topicTag`, `String alertPreset`, `Instant remindAt`, `Boolean clearReminder` | Partial update: null fields are untouched. |
| `UpdateProfileRequest` | `LocalTime digestTime`, `String digestDays`, `String timezone` | Jackson parses `"HH:MM"` into `LocalTime`; null fields are untouched. |
| `PushSubscriptionRequest` | `String pushSubscriptionJson` | Required non-blank, ≤8000 chars. |
| `ErrorResponse` | `int status`, `String error`, `String message`, `Instant timestamp` | Body of all error responses from `GlobalExceptionHandler`. |

There are no Bean Validation annotations (`@Valid`); validation is performed explicitly in services and controllers with `IllegalArgumentException` (mapped to 400). Jackson deserialization failures (malformed JSON, bad timestamps, type mismatch) are mapped to 400 by `GlobalExceptionHandler`.

### 6.5 `LinkService` — link lifecycle and reminder presets

Constants: tonight reminder time `20:00`, weekend reminder time `10:00`, default topic `General`, default duration `5` minutes, max URL length `2048`, max note length `500`, max topic length `100`.

**`createLink(CreateLinkRequest)`** (`@Transactional`, returns saved `Link` → HTTP 201):

1. Rejects null request/blank `url` ("url is required"); trims the URL; rejects length > 2048; parses with `java.net.URI` and requires scheme `http`/`https` and a non-blank host ("url must use http or https scheme" / "url must include a valid host" / "Invalid url: …").
2. Rejects negative `estDurationMins` ("estDurationMins must be >= 0"); defaults null duration to `5`.
3. Normalizes `userNote` (trim, >500 → error, empty → null) and `topicTag` (null/blank → `General`, trim, >100 → error).
4. Loads/creates the default profile and resolves its timezone (invalid/missing timezone falls back to `Asia/Kolkata`).
5. Detects `platform` from the host: `youtube.com`/`youtu.be` (and subdomains) → `youtube`; `instagram.com`/`instagr.am` (and subdomains) → `instagram`; otherwise `web`.
6. Resolves the reminder (`alertPreset` + optional `remindAt`) in the profile's timezone:

| `alertPreset` | Resulting `alertPreset` | `remindAt` |
| --- | --- | --- |
| null / blank | `CUSTOM` if `remindAt` present, else `NONE` | explicit `remindAt` or null |
| `NONE` | `NONE` | null (any supplied `remindAt` ignored) |
| `DIGEST` | `DIGEST` | null |
| `CUSTOM` | `CUSTOM` | required, else "remindAt is required when alertPreset is CUSTOM" |
| `TONIGHT` | `TONIGHT` | explicit `remindAt` if provided, else today 20:00 local (or tomorrow 20:00 if now is at/after 20:00) |
| `WEEKEND` | `WEEKEND` | explicit `remindAt` if provided, else Saturday 10:00 local (today if it is Saturday before 10:00, otherwise the next Saturday) |
| anything else | — | `IllegalArgumentException`: "Invalid alertPreset: … Allowed values: NONE, TONIGHT, WEEKEND, DIGEST, CUSTOM" |

   The server does not reject past `remindAt` values on create; the frontend blocks past times, and a past time would be immediately due for the scheduler.
7. Builds a `Link` with `status = ACTIVE`, `snoozeCount = 0`, defaults (`platform`, `title = null`, `thumbnailUrl = null`), saves it, and schedules enrichment **after commit** via `TransactionSynchronizationManager.registerSynchronization(afterCommit → enrichmentService.enrichLinkAsync(id))` (or calls it directly if no transaction synchronization is active). This guarantees the async worker only reads the committed row.

**`updateLink(UUID, UpdateLinkRequest)`** (`@Transactional`): 404 if not found; null request → "Request body is required". Applies non-null fields: `userNote` (normalized, blank clears to null), `topicTag` (normalized to `General` when blank). Reminder update precedence:
- `clearReminder == true` → `remindAt = null`, `alertPreset = NONE` (wins over other reminder fields);
- else non-blank `alertPreset` → `resolveReminder(alertPreset, remindAt, zone)` and sets both fields (presets are resolved relative to the profile timezone; `CUSTOM` requires `remindAt`);
- else non-null `remindAt` → sets `remindAt` and `alertPreset = CUSTOM`.

Editing does not change status or re-run enrichment.

**Other operations**

- `getDueLinks()` (read-only): `ACTIVE` links with `remindAt <= now`, ordered by `remindAt ASC`.
- `getMoodLinks(int maxMins)` (read-only): rejects negative values; returns `ACTIVE` links with `estDurationMins <= maxMins`, ordered `createdAt DESC`.
- `getLibraryGroupedByTopic()` (read-only): loads all `ACTIVE` links ordered `createdAt DESC` and groups into a `LinkedHashMap<String, List<Link>>` keyed by `topicTag` (blank → `General`). Because it iterates newest-first, both the topic order and the links inside each topic are newest-first. `DONE`, `ARCHIVED`, and `SNOOZED` links are excluded from the library response, so marking a link done removes it from the reading list.
- `snoozeLink(UUID id, int days)`: rejects `days <= 0`; sets `remindAt = now + days` (days), `alertPreset = CUSTOM`, `status = ACTIVE`, increments `snoozeCount`; 404 if missing. Controller default `days = 2`; the library card sends `days=1`.
- `rescheduleReminder(UUID id, Instant newRemindAt)`: rejects null; sets `remindAt = newRemindAt`, `alertPreset = CUSTOM`, `status = ACTIVE`, increments `snoozeCount`; 404 if missing. Used by the alert card's "Snooze 5m".
- `markDone(UUID id)`: sets `status = DONE` and saves.
- `deleteLink(UUID id)`: 404 if missing, otherwise deletes the row.

### 6.6 `ProfileService` — single default profile and digest settings

LinkRet is a single-user/personal deployment with no login. A single `UserProfile` row is auto-created on first use:

| Default field | Value |
| --- | --- |
| `email` | `demo@linkret.local` (`DEFAULT_DEMO_EMAIL`) |
| `digestTime` | `20:00` |
| `digestDays` | `SUN` |
| `timezone` | `Asia/Kolkata` |

- **`getOrCreateDefaultProfile()`** (`@Transactional`): looks up by email; if absent, saves a new profile; if a concurrent request triggers a unique-constraint `DataIntegrityViolationException`, re-fetches the row. This makes the endpoint safe on the very first concurrent requests after startup.
- **`updateProfile(UpdateProfileRequest)`** (`@Transactional`): null body → error. Applies non-null fields:
  - `digestTime` — accepted as `LocalTime` (JSON `HH:MM` or `HH:MM:SS`; invalid values fail Jackson parsing → 400).
  - `digestDays` — normalized by `normalizeDigestDays`: splits on commas and/or whitespace, uppercases, accepts abbreviations and full names (`MON/MONDAY`, `TUE/TUES/TUESDAY`, `WED/WEDNESDAY`, `THU/THUR/THURS/THURSDAY`, `FRI/FRIDAY`, `SAT/SATURDAY`, `SUN/SUNDAY`), deduplicates preserving order, returns comma-separated canonical codes. `DAILY` returns `DAILY` immediately. Blank throws "digestDays must not be blank"; unknown tokens throw "Invalid digestDays value '…'. Use MON,TUE,WED,THU,FRI,SAT,SUN or DAILY".
  - `timezone` — trimmed, non-blank, validated with `ZoneId.of` ("Invalid timezone: …" on failure).
- **`savePushSubscription(PushSubscriptionRequest)`** (`@Transactional`): requires non-blank `pushSubscriptionJson` ("pushSubscriptionJson is required"), trims, rejects >8000 chars ("pushSubscriptionJson is too large"), stores the raw subscription JSON string on the default profile and returns it. JSON structure is validated later when sending a push (missing `endpoint`/`keys.p256dh`/`keys.auth` produces `[PUSH-FAIL]`).

Both `GET /api/profile` and `PUT /api/profile` return the `UserProfile` entity directly (including `pushSubscriptionJson`, `digestTime`, `digestDays`, `timezone`, `email`, `id`, `createdAt`).

### 6.7 Enrichment pipeline (`EnrichmentService` + `LinkEnrichmentWriter`)

Enrichment is the only code that scrapes external pages and calls Gemini. It runs asynchronously on `enrichmentExecutor` and never blocks or fails link capture.

**Entry point and resilience**

- `@Async("enrichmentExecutor") enrichLinkAsync(UUID linkId)`: loads the link, retrying up to 3 times with 100 ms/200 ms backoff in case of scheduling races; missing link logs "Enrichment skipped: link not found id=…" and returns.
- Takes a snapshot of `url`, `platform`, existing `topicTag` and `title`, then:
  1. `scrapeMetadata(url)` — never throws to the caller (returns empty metadata on failure).
  2. `bestTitle = scraped title or existing title`.
  3. `classify(url, bestTitle, platform)` — Gemini when configured, otherwise Java-aware heuristics.
  4. `enrichmentWriter.apply(linkId, title (≤500), thumbnailUrl, topicTag, estDurationMins)`.
  5. Logs `Enriched link id=… platform=… topicTag=… estDurationMins=… titlePresent=…`.
- Any exception falls into a catch block that logs "Enrichment failed for link id=…" and still applies a heuristic classification (`existingTitle`, `platform`) with null title/thumbnail via `LinkEnrichmentWriter` (caught separately if that save also fails).

**HTTP scraping (Jsoup 1.24.1)**

- Constants: 5-second timeout, max body size 512 KB, user agent `Mozilla/5.0 (compatible; LinkRetBot/1.0; +https://linkret.local)`, `followRedirects(true)`, `ignoreHttpErrors(true)`.
- **Title priority**: `meta[property=og:title]` → `meta[name=twitter:title]` → `document.title()`. Values are taken from the `content` attribute (or `href` fallback), trimmed, blank normalized to null.
- **Thumbnail priority**: `og:image` → `og:image:url` → `og:image:secure_url` → `twitter:image`, resolved through `resolveThumbnailUrl`:
  - rejects `data:`, `blob:`, `javascript:` URLs;
  - resolves relative URLs against the document base URI (falling back to the page URL), encoding spaces;
  - accepts only `http`/`https` with a host, rejects results longer than 2048 chars.
- If no usable thumbnail is found, a **YouTube thumbnail** is derived from YouTube URLs: `youtu.be/<id>`, `youtube.com/watch?v=<id>`, `/shorts/<id>`, `/embed/<id>`, `/live/<id>`, with IDs matching `[A-Za-z0-9_-]{6,20}` → `https://i.ytimg.com/vi/{id}/hqdefault.jpg`. This derivation also runs when scraping is skipped for an unsafe URL.
- Scrape failures (blocked sites, timeouts, non-HTML, etc.) are logged at INFO ("Metadata scrape skipped…") and still return the YouTube thumbnail if derivable.

**SSRF guard** (`isSafeRemoteUrl`, applied before any Jsoup request)

- Requires an `http`/`https` URI with a host.
- Blocks hostnames `localhost`, `*.localhost`, `*.local`, `*.internal`.
- Resolves all addresses with `InetAddress.getAllByName(host)` and rejects the request if **any** resolved address is non-public: any-local (`0.0.0.0`), loopback, link-local, site-local, multicast, IPv4 `0.0.0.0/8`, IPv4 carrier-grade NAT `100.64.0.0/10`, IPv6 unique local `fc00::/7`.
- Resolution failures or malformed URLs are treated as unsafe (skip scraping; link is still saved with heuristic enrichment).
- Nuance: Jsoup is configured to follow HTTP redirects, and redirect targets are not re-validated against the SSRF guard, so a public URL redirecting to an internal address is a residual risk on untrusted deployments. The connect timeout also caps request time.

**Gemini classification (optional, free tier)**

- Enabled only when `GEMINI_API_KEY` is non-blank. Model from `GEMINI_MODEL` (default `gemini-2.5-flash`; sanitized against `[A-Za-z0-9._-]+`, falling back to the default). Base URL from `GEMINI_API_BASE` (default `https://generativelanguage.googleapis.com`; must start with `http://` or `https://`, trailing slashes trimmed, otherwise default).
- Request: `POST {base}/v1beta/models/{model}:generateContent` with headers `Content-Type: application/json` and `x-goog-api-key: <key>`, 10-second HTTP timeout, body:
  ```json
  {
    "contents": [{ "parts": [{ "text": "<prompt>" }] }],
    "generationConfig": { "temperature": 0, "responseMimeType": "application/json" }
  }
  ```
  The prompt asks the model to classify the link for a Java developer reading library and return **only** a compact JSON object with `topicTag` (one of `Core Java, Spring Boot, JVM Internals, Concurrency, Java 21, Testing, Build Tools, General`) and `estDurationMins` (integer: 2 for short/reel, 5 for article, 15 for typical video, 30 for long tutorial), followed by URL, platform and title.
- Response parsing: reads `candidates[0].content.parts[0].text`; extracts the JSON object block with regex `\{.*\}` (DOTALL); reads `topicTag` and `estDurationMins`. `estDurationMins` is accepted only if it converts to an int in **1–600**, otherwise ignored. `topicTag` is normalized:
  - exact case-insensitive match against the eight allowed tags → canonical tag;
  - otherwise alias heuristics in order: contains `spring`/`webflux`/`actuator` → Spring Boot; `thread`/`concurren`/`reactive` → Concurrency; `jvm`/`garbage`/`bytecode`/`classloader`/`graal`/`gc` → JVM Internals; `java 21`/`jdk 21`/`pattern matching`/`sealed`/`record` → Java 21; `test`/`junit`/`mockito` → Testing; `maven`/`gradle`/`build` → Build Tools; `core java`/`java`/`jdk`/`collections`/`stream`/`lambda` → Core Java; else `General`.
- Any non-2xx status, network error, blank text, unparseable JSON, or missing both fields causes a fallback to heuristics (with warnings logged).

**Heuristic classification** (`heuristicClassification`, also the fallback when Gemini is absent or fails)

- Duration: `2` minutes when URL contains `/shorts/`, `/reel/`, `/reels/`, or `instagram.com/reel`, or platform is `instagram`; `15` when platform is `youtube` or URL contains `youtube.com/watch` / `youtu.be/`; otherwise `5`.
- Topic by keyword precedence over lowercased `url + " " + title`:
  1. **Spring Boot**: `spring boot`, `springboot`, `spring-boot`, `spring.io`, `spring framework`, `spring mvc`, `spring data`, `spring security`, `webflux`, `actuator`, `spring cloud`
  2. **Concurrency**: `thread`, `concurrency`, `virtual thread`, `executor`, `completablefuture`, `reactive`, `jep 444`, `jep 425`, `synchronized`, `lock-free`, `forkjoin`
  3. **JVM Internals**: `jvm`, `garbage collection`, `garbage collector`, `classloader`, `bytecode`, `graal`, `heap`, `jit`, `memory model`, `profiling`, `jmh`, `java flight recorder`, `gc `
  4. **Java 21**: `java 21`, `java21`, `jdk 21`, `jdk21`, `pattern matching`, `sealed class`, `sealed interface`, `record class`, `records`, `text block`, `structured concurrency`
  5. **Testing**: `junit`, `mockito`, `testcontainers`, `assertj`, `testing`, `tdd`, `integration test`, `unit test`, `rest assured`
  6. **Build Tools**: `maven`, `gradle`, `jlink`, `jpackage`, `jbang`, `build tool`, `dependency management`, `pom.xml`, `build.gradle`
  7. **Core Java**: `java`, `jdk`, `jre`, `oracle`, `openjdk`, `collections`, `stream api`, `lambda`, `generics`, `javadoc`, `core java`, `oop`
  8. Otherwise **General**.

**`LinkEnrichmentWriter.apply(linkId, title, thumbnailUrl, topicTag, estDurationMins)`**

Runs in its own short `@Transactional` method and writes **only enrichment-owned fields**, so user actions taken while scraping/classifying (done, snooze, delete, note/topic edits) are never overwritten:

- Loads the row fresh; returns quietly if the id is null or the row was deleted.
- Sets `title` only if a non-blank title was supplied **and** the current title is blank.
- Sets `thumbnailUrl` only if supplied non-blank **and** the current thumbnail is blank.
- Sets `topicTag` only when the current topic is blank or `General` (i.e., the user did not pick a specific topic) and a non-blank classified topic was supplied. A user-selected specific topic is preserved; an explicitly chosen `General` is indistinguishable from the default and can therefore be replaced by the classifier.
- Updates `estDurationMins` whenever a non-null value `>= 0` is supplied.
- Guarantees `topicTag` defaults to `General` if still blank.

### 6.8 Alert scheduler (`scheduler/AlertScheduler.java`, 328 lines)

`@Component` with `@Scheduled(fixedRate = 30000)` on `dispatchSmartAlerts()` (`@Transactional`). Every ~30 seconds (measured between start times; Spring Boot's default single-thread scheduler), it captures `Instant now` and runs two passes:

**A. Time-based alerts (`dispatchTimeBasedAlerts(now)`)**

1. Queries `ACTIVE` links with `remindAt <= now`, ordered by `remindAt ASC`. Exits if none.
2. Per link (skipping links with null `userId` or `id`):
   - Loads the user's existing `TIME_BASED` alert rows once per user and builds dedupe keys `linkId@scheduledFor.toEpochMilli()` from each row's `linkIdsJson`.
   - Computes the current key from `link.id` and `scheduledFor = link.remindAt` (or `now` if null). If already present, skips — no duplicate notification for the same link at the same scheduled instant. Snoozing/rescheduling changes `remindAt`, producing a new key so the reminder fires again.
   - Loads the user's profile (may be null; push service handles that).
   - Title: `"Time to revisit: " + safeTitle(link)`. Body: `"<title> (<duration> min) - saved from <platform>."` (duration null → `"a few minutes"`; platform null → `"web"`).
   - Calls `pushNotificationService.sendNotification(profile, title, body, data)` with `data = { type: "TIME_BASED", linkId, url, platform }`.
   - Persists an `Alert` row: `userId`, `linkIdsJson = [linkId]`, `alertType = TIME_BASED`, `scheduledFor = remindAt or now`, `sentAt = now`; adds the key to the in-memory dedupe set; logs `Dispatched TIME_BASED alert userId=… linkId=… remindAt=…`.
3. `safeTitle(link)` picks the first non-blank of `title`, `userNote`, `url`, trimmed to 80 chars (longer → first 77 chars + `...`).

**B. Digest bundling (`dispatchDigestAlerts(now)`)**

Iterates every row in `user_profiles`. Each profile is processed in a try/catch that logs a warning (`Digest dispatch failed for userId=…`) and continues with other profiles. For each profile:

1. Resolves the zone (`Asia/Kolkata` fallback for invalid/missing timezone) and local `zonedNow`.
2. Parses `digestDays` (`parseDigestDays`: blank → Sunday; comma/whitespace-separated codes with the same abbreviations/full names as `ProfileService`; `DAILY` expands to all 7 days; unknown tokens ignored; empty result → Sunday).
3. Checks that today's local day-of-week is included; otherwise returns.
4. Computes `scheduledToday = localDate.atTime(digestTime)` (digest time defaults to 20:00 if somehow null). Returns unless `zonedNow` is within the **20-minute window** from `digestTime` to `digestTime + 20 min` inclusive. Combined with the 30-second poll, a digest fires within the first ~30 seconds of the configured local time.
5. Dedupes the digest slot: if an `Alert` exists for `(userId, DIGEST, scheduledFor = scheduledToday.toInstant())`, returns — exactly one digest per scheduled day/slot.
6. Loads the user's `ACTIVE` links with `remindAt IS NULL` ordered `createdAt DESC`. If none, returns without recording an empty digest.
7. Collects IDs already delivered in any prior `DIGEST` alert (`loadDigestedLinkIds`). Bundles eligible links — preset null/blank (legacy) or `DIGEST`, and not already digested. If nothing is eligible, returns.
8. Selects up to the **5 newest** eligible links for the notification/alert (`bundled.size() > 5 ? first 5 : all`), while the title reports the full bundle count.
9. Title: `"Your LinkRet digest (N saved link[s])"`. Body: selected titles (via `safeTitle`) each with ` (Nm)` when duration is known, joined by `" | "`, plus `" +K more"` when more than five were bundled.
10. Push data: `{ type: "DIGEST", count: <total bundled>, linkIds: [selected UUID strings] }` — note there is no `url` field, so notification clicks open the app scope root.
11. Calls `pushNotificationService.sendNotification(...)`.
12. Records one `Alert` row with `alertType = DIGEST`, `linkIdsJson` containing the **selected** link IDs (max 5), `scheduledFor`, `sentAt = now`, and logs `Sent DIGEST alert userId=… count=… scheduledFor=…`.
    Because only the selected links are recorded as digested, any links beyond the first five remain eligible and roll into the next digest (if still `ACTIVE` and still unread) instead of being lost; links in the first five are never repeated.

Notes: JSON helpers (`toJsonArray`, `parseJsonUuidArray`) tolerate malformed/legacy data; all alert/push calls are inside the scheduled transaction, while `PushNotificationService` swallows delivery errors so push failures do not roll back alert recording. `dispatchSmartAlerts` and the dedupe queries make redundant sends unlikely even across overlapping runs, though there is no database unique constraint on alerts.

### 6.9 Web Push delivery (`service/PushNotificationService.java`, 348 lines)

The project implements Web Push directly on JDK 21 primitives (`HttpClient`, `KeyPairGenerator`, `KeyAgreement`, `Mac`, `Cipher`, `Signature`) — the Maven POM has **no** `web-push`/`webpush-java` library dependency.

**Configuration check and fallback**

- Reads `linkret.vapid.public-key` and `linkret.vapid.private-key` (empty by default).
- `sendNotification(profile, title, body, data)`:
  1. Builds payload JSON via Jackson: `{ "title": title or "LinkRet", "body": body or "", "data": { … } }` (string-escaped fallback if serialization fails).
  2. If the VAPID public key, VAPID private key, profile, or `pushSubscriptionJson` is missing/blank: logs at INFO `[PUSH-LOG] Web Push not fully configured; logging payload instead. userId=… title=… body=… payload=…` and returns.
  3. Otherwise calls `sendWebPush(subscriptionJson, payload)`; logs INFO `[PUSH-SENT] userId=… title=…`.
  4. Any exception is caught and logged at WARN as `[PUSH-FAIL] userId=… reason=… payload=…` — delivery issues never fail the scheduler, and the payload is logged for diagnosis. (Payloads include link titles/URLs; on a personal deployment that is acceptable, but logs should be treated as containing saved-link metadata.)

**Subscription parsing and HTTP request**

- Parses the subscription JSON; extracts `endpoint`, `keys.p256dh`, `keys.auth`; missing/blank any → `IllegalArgumentException("Invalid push subscription JSON (missing endpoint/keys)")`.
- Base64url-decodes `p256dh` and `auth`.
- Builds the request: `POST <endpoint>`, timeout 10 s, `HttpClient` connect timeout 5 s, headers:
  - `TTL: 60`
  - `Content-Encoding: aes128gcm`
  - `Content-Type: application/octet-stream`
  - `Authorization: vapid t=<JWT>, k=<VAPID public key>`
- Non-2xx response → `IllegalStateException("Push endpoint returned HTTP <status>: <body truncated to 200 chars>")`.

**Payload encryption — RFC 8291 / RFC 8188 `aes128gcm`**

1. Validates the UA public key (`p256dh`) is 65 bytes starting with `0x04` (uncompressed P-256 point) and `auth` is exactly 16 bytes.
2. Generates an ephemeral P-256 (`secp256r1`) key pair (`KeyPairGenerator`).
3. Computes the ECDH shared secret between the ephemeral private key and the UA public key.
4. Derives keys:
   - `IKM = HKDF-Expand(HKDF-Extract(salt = authSecret, ikm = sharedSecret), info = "WebPush: info\0" || uaPublicRaw || asPublicRaw, 32)` (RFC 8291 `WebPush: info\0` info with both uncompressed public keys).
   - Generates a random 16-byte `salt`.
   - `PRK = HKDF-Extract(salt, IKM)`.
   - `CEK = HKDF-Expand(PRK, "Content-Encoding: aes128gcm\0", 16)`.
   - `NONCE = HKDF-Expand(PRK, "Content-Encoding: nonce\0", 12)`.
   - HKDF is implemented with `HmacSHA256` (extract = HMAC(salt, ikm); expand = HMAC(prk, info || 0x01) truncated).
5. Appends the RFC 8188 padding/delimiter byte `0x02` to the payload plaintext and encrypts with `AES/GCM/NoPadding`, 128-bit tag, using CEK and NONCE.
6. Builds the `aes128gcm` body header: 16-byte salt + 4-byte record size `4096` (`00 00 10 00`) + 1-byte key id length `65` + 65-byte sender (ephemeral) public key, followed by the ciphertext + GCM tag. Payloads are small enough to fit one record.

**VAPID JWT (RFC 8292)**

- Audience: endpoint scheme + `://` + host + optional `:port`.
- Expiry: now + 12 hours.
- Header `{"typ":"JWT","alg":"ES256"}`; payload `{"aud":"<audience>","exp":<epoch seconds>,"sub":"mailto:admin@linkret.local"}` (the `sub` is a fixed placeholder, not configurable via env).
- Signs `base64url(header).base64url(payload)` with `SHA256withECDSA`, converts the DER signature to the 64-byte JOSE `r || s` form, and produces `base64url(header).base64url(payload).base64url(sig)`.
- The VAPID private key is a raw 32-byte P-256 scalar, base64url-encoded, decoded into an EC private key; the public key is used directly in the `k=` authorization parameter.

Operational note: the live Azure instance has VAPID keys configured and `/api/profile/push-config` reports `configured: true`; no browser push subscription has been left stored on the live profile (live tests cleaned up after themselves). Sending happens only inside the scheduler when a timed reminder or digest is due and a subscription exists.

### 6.10 Error handling (`GlobalExceptionHandler`)

`@RestControllerAdvice` produces JSON `ErrorResponse { status, error, message, timestamp }` for every unhandled controller exception:

| Exception | HTTP | `error` | `message` |
| --- | --- | --- | --- |
| `ResourceNotFoundException` | 404 | Not Found | exception message (e.g., `Link not found with id: <uuid>`) |
| `NoResourceFoundException`, `NoHandlerFoundException` | 404 | Not Found | `Resource not found` |
| `HttpRequestMethodNotSupportedException` | 405 | Method Not Allowed | `Method not allowed: <METHOD>` |
| `HttpMediaTypeNotSupportedException` | 415 | Unsupported Media Type | `Content-Type not supported. Use application/json.` |
| `IllegalArgumentException` | 400 | Bad Request | exception message (validation messages; also from `Instant.parse` failures in `/remind`) |
| `HttpMessageNotReadableException` | 400 | Bad Request | `Malformed or missing JSON request body` |
| `MethodArgumentTypeMismatchException` | 400 | Bad Request | `Invalid value for parameter '<name>'` |
| `MissingServletRequestParameterException` | 400 | Bad Request | `Missing required parameter: <name>` |
| `MethodArgumentNotValidException` | 400 | Bad Request | first field error (`<field> <defaultMessage>`), or `Validation failed` |
| any other `Exception` | 500 | Internal Server Error | `An unexpected error occurred` (stack trace logged server-side) |

`timestamp` is an `Instant`. The handler centralizes all 4xx/5xx API errors, while static missing resources also map through `NoResourceFoundException` to a JSON 404.

### 6.11 Security posture

- **Secrets**: only environment variables / Spring properties bound to env vars (`DB_URL`, `DB_USER`, `DB_PASSWORD`, `GEMINI_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `APP_CORS_ORIGINS`). `.env` is git-ignored; `.env.example` contains placeholders only; Azure secrets live in App Service settings.
- **Transport**: HTTPS-only on live Azure with TLS ≥ 1.2 and HSTS header; strict CSP + `nosniff`, `X-Frame-Options: SAMEORIGIN`, referrer policy, permissions policy on every response (except H2 console CSP exemption in local dev).
- **CORS**: `/api/**` allows same-origin by default plus `http://localhost:*`, `http://127.0.0.1:*`, `chrome-extension://*`, and explicitly configured `APP_CORS_ORIGINS` patterns; methods GET/POST/PUT/PATCH/DELETE/OPTIONS.
- **Input validation**: server-side URL scheme/host/2048 length checks, note ≤500, topic ≤100, duration ≥0, preset allowlist, ISO-8601 `remindAt` parsing, digest day/timezone validation, push subscription size ≤8000, malformed JSON → clean 400.
- **XSS / injection**: no string-concatenated SQL (Spring Data derived queries with bound parameters); frontend escapes all dynamic HTML via `escHtml`, validates URLs via `safeHttpUrl`, uses `rel="noopener noreferrer"` on external links, and runs under `script-src 'self'` with no inline scripts/handlers.
- **SSRF / outbound safety**: Jsoup requests pass `isSafeRemoteUrl` (scheme allowlist, localhost/private hostname block, resolved-IP public check, 5 s timeout, 512 KB body cap); thumbnail URLs allow only http(s) ≤2048 resolved against the page base; Gemini and push outbound calls use 10 s timeouts. Residual gap: Jsoup follows redirects without re-validating the redirect target, and DNS resolution and connection are separate steps (DNS rebinding).
- **Bounded resources**: enrichment uses a fixed thread pool (2–4 threads, queue 100); H2 console disabled outside `local`; 500 errors do not leak internals.
- **Authentication/authorization**: intentionally absent — the app exposes a single shared default profile. Anyone who can reach the URL can read/write the library, profile and push subscription. This is acceptable for a personal free-tier tool but must be addressed before multi-user or sensitive use.

---

## 7. REST API Reference

Base URL: same origin as the app (`https://linkret-java.azurewebsites.net` live, `http://localhost:8080` locally). Request and response bodies are JSON (`Content-Type: application/json`) except where noted. Path `{id}` parameters are UUIDs; a malformed UUID yields `400` ("Invalid value for parameter 'id'"). There is no authentication (single default profile). Error responses use the `ErrorResponse` shape `{status, error, message, timestamp}`.

### 7.1 Endpoint summary

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Liveness/health probe | `200 {"status":"ok","service":"linkret"}` |
| `POST` | `/api/links` | Save a link (and schedule async enrichment) | `201` `Link` |
| `GET` | `/api/links/library` | Active links grouped by topic | `200 { "<topic>": [Link, …] }` |
| `GET` | `/api/links/due` | Active links with `remindAt <= now` | `200 [Link, …]` |
| `GET` | `/api/links/mood?maxMins=10` | Active links within a duration budget (default `10`) | `200 [Link, …]` |
| `PATCH` | `/api/links/{id}` | Partial update: note, topic, reminder preset/times | `200` `Link` |
| `PATCH` | `/api/links/{id}/remind` | Reschedule reminder to an exact instant | `200` `Link` |
| `PATCH` | `/api/links/{id}/snooze?days=2` | Snooze from now (default 2 days, must be > 0) | `200` `Link` |
| `PATCH` | `/api/links/{id}/done` | Mark done (removes from active library) | `200` `Link` |
| `DELETE` | `/api/links/{id}` | Delete permanently | `204` (no body) |
| `GET` | `/api/profile` | Get default profile + digest settings + push subscription | `200` `UserProfile` |
| `PUT` | `/api/profile` | Update digest time/days/timezone | `200` `UserProfile` |
| `GET` | `/api/profile/push-config` | VAPID public key and configured flag | `200 {vapidPublicKey, configured}` |
| `POST` | `/api/profile/push-subscription` | Store browser push subscription JSON | `200` `UserProfile` |
| `GET` | `/save`, `/save/` | Static Save page (forward) | `200` HTML |
| `GET` | `/library`, `/library/` | Static Library page (forward) | `200` HTML |
| `GET` | `/` and static assets | Landing page, JS, CSS, manifest, SW, icons, images | `200` |

### 7.2 Link endpoints in detail

**`POST /api/links`** — request fields:

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `url` | string | yes | Trimmed; ≤2048 chars; must parse as URI with `http`/`https` scheme and valid host. Invalid → 400 (`url is required`, `url must be at most 2048 characters`, `url must use http or https scheme`, `url must include a valid host`, or `Invalid url: …`). |
| `userNote` | string | no | Trimmed; ≤500 chars; blank → stored `null`. |
| `alertPreset` | string | no | Case-insensitive `NONE`, `TONIGHT`, `WEEKEND`, `DIGEST`, `CUSTOM`; blank/null behaves as no preset (CUSTOM if `remindAt` is given, else NONE). Other values → 400 listing allowed presets. |
| `remindAt` | ISO-8601 instant | required for `CUSTOM` | e.g. `2026-12-20T15:30:00Z`. Optional override for `TONIGHT`/`WEEKEND`; ignored for `NONE`/`DIGEST`. Past instants are accepted by the backend (the client prevents them). |
| `topicTag` | string | no | Trimmed; ≤100 chars; blank/omitted → `General`. |
| `estDurationMins` | integer | no | `>= 0`; omitted → `5`; negative → 400. |

Trimmed `platform` is derived from the URL host. Returns the newly created `Link` JSON (HTTP 201) immediately; `title`, `thumbnailUrl` are `null` until async enrichment completes, and `estDurationMins`/`topicTag` may be updated by enrichment afterwards.

Example:

```http
POST /api/links
Content-Type: application/json

{
  "url": "https://spring.io/guides/gs/rest-service/",
  "userNote": "Reread before the Spring upgrade",
  "topicTag": "Spring Boot",
  "alertPreset": "TONIGHT"
}
```

```json
{
  "id": "UUID",
  "userId": "UUID",
  "url": "https://spring.io/guides/gs/rest-service/",
  "platform": "web",
  "title": null,
  "thumbnailUrl": null,
  "userNote": "Reread before the Spring upgrade",
  "topicTag": "Spring Boot",
  "estDurationMins": 5,
  "status": "ACTIVE",
  "remindAt": "2026-12-22T14:30:00Z",
  "alertPreset": "TONIGHT",
  "snoozeCount": 0,
  "createdAt": "2026-12-22T09:12:45.123Z"
}
```

**`GET /api/links/library`** — returns an object whose keys are topic names and values are arrays of active links, newest-first. Empty library returns `{}`. Done, snoozed-status, and archived links are not included (snooze operations keep/set status ACTIVE, so snoozed links remain in the library; only `markDone` sets DONE).

**`GET /api/links/due`** — returns active links whose `remindAt <= now`, ordered ascending by `remindAt`. Digest links (no `remindAt`) and un-reminded links are excluded.

**`GET /api/links/mood?maxMins=10`** — integer query parameter, default `10`. Negative → `400 {"message":"maxMins must be >= 0"}`. Returns active links with `estDurationMins <= maxMins` ordered `createdAt DESC`.

**`PATCH /api/links/{id}`** — any subset of `{ userNote, topicTag, alertPreset, remindAt, clearReminder }`; 404 if the link does not exist; 400 if body missing/malformed or validation fails. Reminder precedence: `clearReminder: true` clears reminder (`alertPreset=NONE`, `remindAt=null`); else a non-blank `alertPreset` resolves the preset (with optional `remindAt`; `CUSTOM` requires it); else a non-null `remindAt` alone sets `alertPreset=CUSTOM`. Omitting all reminder fields preserves the current reminder ("Keep current reminder" in the edit modal). Note: sending `"userNote": ""` clears the note (stored null); `"topicTag": ""` resets to `General`.

**`PATCH /api/links/{id}/remind`** — body `{"remindAt": "<ISO-8601 instant>"}`. Missing/blank → 400 "remindAt is required in the request body"; unparseable instant → 400 "remindAt must be a valid ISO-8601 instant, e.g. 2026-12-20T15:30:00Z". Sets `remindAt`, `alertPreset=CUSTOM`, `status=ACTIVE`, increments `snoozeCount`, returns the updated link. Used by "Snooze 5m" on alert cards.

**`PATCH /api/links/{id}/snooze?days=2`** — days defaults to 2, must be > 0 ("days must be > 0"). Sets `remindAt = now + days`, `alertPreset=CUSTOM`, `status=ACTIVE`, increments `snoozeCount`, returns the link. Existing reminder/alerts for older times don't block the new time (scheduler key includes `remindAt`).

**`PATCH /api/links/{id}/done`** — sets `status=DONE`, returns the link. **`DELETE /api/links/{id}`** — deletes and returns `204 No Content`; unknown ID returns 404.

A `Link` JSON object has the fields shown in the create example (`id`, `userId`, `url`, `platform`, `title`, `thumbnailUrl`, `userNote`, `topicTag`, `estDurationMins`, `status`, `remindAt`, `alertPreset`, `snoozeCount`, `createdAt`).

### 7.3 Profile endpoints in detail

**`GET /api/profile`** returns the auto-created default profile:

```json
{
  "id": "UUID",
  "email": "demo@linkret.local",
  "pushSubscriptionJson": null,
  "digestTime": "20:00:00",
  "digestDays": "SUN",
  "timezone": "Asia/Kolkata",
  "createdAt": "…"
}
```

**`PUT /api/profile`** accepts any subset of:
- `digestTime`: local time, e.g. `"20:00"` or `"20:00:00"` (Jackson parses to `LocalTime`; invalid format → 400 malformed body).
- `digestDays`: comma/space-separated day codes or names (`MON`/`MONDAY` … `SUN`/`SUNDAY`, plus `TUE/TUES`, `THU/THUR/THURS`) or `DAILY`; normalized to canonical comma-separated codes (`"MON,WED,FRI"`) or `"DAILY"`; blank → 400; unknown token → 400 listing valid values.
- `timezone`: IANA zone ID validated with `ZoneId.of` (e.g. `Asia/Kolkata`, `America/New_York`); blank → 400 "timezone must not be blank"; invalid → 400 "Invalid timezone: …".

Returns the updated profile. The frontend always sends all three fields; other clients may send partial updates. Note: `PUT` with a `digestDays` that normalizes to an existing order preserves the input's first-seen order via `LinkedHashSet`.

**`GET /api/profile/push-config`** returns `{"vapidPublicKey": "<key or empty string>", "configured": true|false}` based on whether `linkret.vapid.public-key` is non-blank. Never returns the private key.

**`POST /api/profile/push-subscription`** accepts `{"pushSubscriptionJson": "<stringified PushSubscription JSON>"}`. Validation: required non-blank, trimmed, ≤8000 chars; returns the updated profile. The stored string is expected to contain `endpoint` and `keys.p256dh` / `keys.auth` (validated at push time). There is no delete-subscription endpoint; re-posting replaces it.

**`GET /api/health`** returns `{"status":"ok","service":"linkret"}` and is used as the Render health check and for uptime/cold-start checks.

### 7.4 HTTP behavior and errors

- Unsupported HTTP method on a mapped path → `405` with `{"message":"Method not allowed: <METHOD>"}`.
- Wrong `Content-Type` on a JSON body (e.g., `text/plain`) → `415 {"message":"Content-Type not supported. Use application/json."}`.
- Malformed JSON / wrong field types → `400 {"message":"Malformed or missing JSON request body"}` (Jackson parse failures).
- Missing required query parameter (e.g., `/api/links/mood` without `maxMins` is allowed due to default; a genuinely missing one such as `/snooze?days=` empty is treated as default) produces Spring's standard handling wrapped by the advice.
- Unknown API routes → `404 {"message":"Resource not found"}`.
- All error bodies: `{"status": <int>, "error": "<reason phrase>", "message": "<human-readable>", "timestamp": "<instant>"}`.
- CORS preflight (`OPTIONS`) on `/api/**` is handled by Spring's CORS registry for allowed origins.

---

## 8. Data Model and Persistence

### 8.1 Logical relationships

```text
user_profiles (1) ──── (N) links        via links.user_id   (logical UUID reference, no DB FK in JPA)
user_profiles (1) ──── (N) alerts       via alerts.user_id  (logical UUID reference)
alerts.link_ids_json stores a JSON array of link UUIDs referenced by that alert
```

There is no user/link authentication model: all rows in normal operation belong to the single default `UserProfile` (`demo@linkret.local`). JPA does not declare entity associations; the `userId` columns are plain `UUID` fields, and repositories query by id/status. Cascade deletes therefore do not happen automatically if a profile were deleted.

### 8.2 `links` table (`com.linkret.model.Link`)

| Column | Java type | SQL type / constraints | Default / notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK, UUID | generated (`GenerationType.UUID`) |
| `user_id` | `UUID` | non-null | profile id |
| `url` | `String` | `TEXT` non-null | trimmed; http/https, ≤2048 validated in service |
| `platform` | `String` | `VARCHAR(32)` non-null | `web`; derived `youtube`/`instagram`/`web` |
| `title` | `String` | `VARCHAR(500)` nullable | filled by async enrichment (≤500) |
| `thumbnail_url` | `String` | `TEXT` nullable | resolved OG/Twitter image or YouTube thumbnail |
| `user_note` | `String` | `TEXT` nullable | ≤500 or null |
| `topic_tag` | `String` | `VARCHAR(100)` non-null | `General`; may be updated by enrichment if General/blank |
| `est_duration_mins` | `Integer` | non-null | `5`; classification updates (1–600 from Gemini, heuristic 2/5/15) |
| `status` | `LinkStatus` enum | `VARCHAR(20)` non-null | `ACTIVE`; values `ACTIVE`, `SNOOZED`, `DONE`, `ARCHIVED` |
| `remind_at` | `Instant` | timestamp nullable | UTC instant; null for no alert / digest |
| `alert_preset` | `String` | `VARCHAR(20)` nullable | default `NONE`; `NONE`, `TONIGHT`, `WEEKEND`, `DIGEST`, `CUSTOM` (nullable for rows created before the column existed) |
| `snooze_count` | `Integer` | non-null | `0`; incremented by snooze and reschedule |
| `created_at` | `Instant` | non-null, not updatable | set in `@PrePersist` if null |

Indexes: `idx_links_status_remind_at (status, remind_at)`, `idx_links_status_duration (status, est_duration_mins)`, `idx_links_user_status (user_id, status)`, `idx_links_created_at (created_at)`. `@DynamicUpdate` ensures UPDATE statements only include changed columns.

### 8.3 `alerts` table (`com.linkret.model.Alert`)

| Column | Java type | SQL type / constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK, UUID | generated |
| `user_id` | `UUID` | non-null | alert recipient's profile id |
| `link_ids_json` | `String` | `TEXT` | default `[]`; JSON array of link UUIDs (TIME_BASED: 1 id; DIGEST: up to 5 selected ids) |
| `alert_type` | `AlertType` enum | `VARCHAR(20)` non-null | `TIME_BASED` or `DIGEST` |
| `scheduled_for` | `Instant` | non-null | link `remindAt` for time-based; digest slot local time converted to instant for digests |
| `sent_at` | `Instant` | nullable | set to dispatch time when recorded (always set by scheduler) |
| `opened_at` | `Instant` | nullable | present in schema; not currently written by any endpoint |

Indexes: `idx_alerts_pending_scheduled (sent_at, scheduled_for)`, `idx_alerts_user_type_scheduled (user_id, alert_type, scheduled_for)`. Used for dedupe and "already digested link" lookups.

### 8.4 `user_profiles` table (`com.linkret.model.UserProfile`)

| Column | Java type | SQL type / constraints | Default |
| --- | --- | --- | --- |
| `id` | `UUID` | PK, UUID | generated |
| `email` | `String` | `VARCHAR(255)` non-null, unique | `demo@linkret.local` |
| `push_subscription_json` | `String` | `TEXT` nullable | browser `PushSubscription` JSON, ≤8000 chars |
| `digest_time` | `LocalTime` | non-null | `20:00` |
| `digest_days` | `String` | `VARCHAR(64)` non-null | `SUN`; canonical comma list or `DAILY` |
| `timezone` | `String` | `VARCHAR(64)` non-null | `Asia/Kolkata`; IANA zone |
| `created_at` | `Instant` | non-null, not updatable | set in `@PrePersist` |

### 8.5 `schema.sql` reference vs. Hibernate-managed schema

`src/main/resources/schema.sql` is a hand-written **reference** PostgreSQL schema (with `pgcrypto`, `gen_random_uuid()` defaults, CHECK constraints for `platform`, `status`, `est_duration_mins >= 0`, `snooze_count >= 0`, `alert_type`, and `ON DELETE CASCADE` FKs on `links.user_id`/`alerts.user_id`). It is **not applied** because `spring.sql.init.mode=never`. Differences from the live JPA-managed schema:

- `schema.sql` has no `alert_preset` column in `links` (added to the entity in a later commit via `ddl-auto=update`).
- `schema.sql` uses real FK constraints and CHECK constraints; Hibernate-created tables do not.
- `schema.sql` has no explicit `title`/index differences beyond the four link indexes and two alert indexes, which match the entities.
- Column types generated by Hibernate vary slightly by dialect (e.g., H2 vs PostgreSQL `TIMESTAMP WITH TIME ZONE` / `VARCHAR`), but the application only relies on JPA mappings.

### 8.6 Persistence profiles and actual storage

| Profile | Activation | Datasource | DDL | H2 console | Where data lives |
| --- | --- | --- | --- | --- | --- |
| default | no profile (production Docker/Render) | PostgreSQL from `DB_URL`/`DB_USER`/`DB_PASSWORD` | `${JPA_DDL_AUTO:update}` | disabled | External Supabase/Neon PostgreSQL |
| `local` | `--spring.profiles.active=local` | `jdbc:h2:mem:linkret;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE`, user `sa`, empty password | `create-drop` | enabled at `/h2-console` | In-memory H2 (lost on restart) |
| `azure` | `SPRING_PROFILES_ACTIVE=azure` | `jdbc:h2:file:/home/linkret;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE` (overridable via `AZURE_H2_URL`), user `sa`, empty password | `update` | disabled | `/home/linkret.mv.db` on Azure App Service persistent `/home` (survives restarts/redeploys) |

Live verification confirmed that link CRUD and profile changes written on the Azure instance remain available after an app restart (persistent H2 file), and the live library/profile were returned to a clean default state after tests.

---

## 9. Chrome Extension (Manifest V3)

Location: `extension/` (not packaged in the Spring Boot jar; loaded unpacked or zipped for Chrome's "Load unpacked"/developer mode).

### 9.1 Manifest (`extension/manifest.json`)

| Key | Value |
| --- | --- |
| `manifest_version` | `3` |
| `name` | `LinkRet.java Quick Save` |
| `version` | `0.2.0` |
| `description` | "Save the current Java page to your LinkRet library with a smart reminder." |
| `icons` | `icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png` |
| `action` | `default_popup: popup.html`, `default_title: "Save Java page to LinkRet"`, matching default icons |
| `permissions` | `activeTab`, `storage` |
| `host_permissions` | `https://linkret-java.azurewebsites.net/*`, `http://localhost/*`, `http://127.0.0.1/*` |
| `optional_host_permissions` | `https://*/*`, `http://*/*` (for custom API bases; requested at save time) |

There is no background service worker in the extension; all logic lives in the popup.

### 9.2 Popup UI (`popup.html` + `popup.css`, 384 lines CSS)

- Header with the extension icon and "LinkRet.java — Save Java · remember it later".
- **URL field** (`#url`), with a `#titleMeta` line showing the active tab/page preview, **Note** (`#note`, maxlength 500), **Java topic** chip row (`#categoryChips`), a "New topic" input + **Add** button, and `#selectedCategoryText` ("Auto — LinkRet picks a Java topic." until a topic is chosen; the first chip is `Auto (General)`).
- **Reminder** panel: chips `No alert` (default active), `30 min`, `1 hr`, `2 hr`, `Tomorrow 9 AM`, `Tonight 8 PM`, `This weekend`, `Digest`; a custom timer number input (1–43200) with Minutes/Hours unit selector (auto-applies on input/blur); an exact `datetime-local` picker; and `#remindPreview` live text.
- **Save Java link** primary button and **Open library** ghost button, `#status` live region, and a collapsible **LinkRet API base** setting (`#apiBase`) pre-filled with `https://linkret-java.azurewebsites.net`, helper text mentioning `http://localhost:8080` for local dev.
- Styling reuses the Java blue/amber palette, system fonts, rounded cards and chip styles from the PWA; honors reduced motion.

### 9.3 Popup behavior (`popup.js`, 707 lines)

- **Defaults**: `DEFAULT_API_BASE = 'https://linkret-java.azurewebsites.net'`; storage keys `linkretApiBase` (in `chrome.storage.sync`) and `linkret.categories.v1` (in `chrome.storage.local`); built-in categories `Core Java, Spring Boot, JVM Internals, Concurrency, Java 21, Testing` plus `General`.
- **On open**: reads active-tab URL (via `chrome.tabs.query` with `activeTab`); pre-fills the URL if it is `http(s)` (replacing `history.state`-less blank popups); fetches `GET <apiBase>/api/links/library` to merge live topic keys into the chip list; restores the API base from sync storage; default reminder mode is "none".
- **Reminder logic** (computed in local time):
  - `30` / `60` / `120` min → `remindAt = now + minutes`, `alertPreset: 'CUSTOM'`.
  - `Tomorrow 9 AM` → next day 09:00, `CUSTOM`.
  - `Tonight 8 PM` → today 20:00 if still in the future, otherwise tomorrow 20:00, sent as preset `TONIGHT`.
  - `This weekend` → Saturday 10:00 (today if Sat before 10:00, else next Saturday), preset `WEEKEND`.
  - `Digest` → no `remindAt`, preset `DIGEST`.
  - Custom timer: 1 minute to 30 days (43200 minutes; "Custom timer is too large (max 30 days)." above that) → `CUSTOM` + `remindAt`.
  - Exact picker: `datetime-local` parsed as local time; must be in the future (tolerance 60 s; "Please pick a future date/time for the alert.").
  - Preview text mirrors the selected option ("No alert - saved to your Java library.", "Reminder set for …", "Included in your next digest.", etc.).
- **Save flow (`onSave`)**:
  1. Validates API base (valid http/https URL, no trailing slash), URL required/≤2048/valid http(s), reminder validity, and refreshes categories if a new topic was typed but not yet added (`Add`).
  2. Calls `chrome.permissions.request({ origins: ['<scheme>//<hostname>/*'] })` for the API host; if denied, stops with "Chrome needs permission to reach <origin>. Click Save again and allow access." Existing host permissions granted in the manifest resolve immediately.
  3. Persists the API base to `chrome.storage.sync`.
  4. `POST <apiBase>/api/links` with `{ url, topicTag, userNote? , alertPreset?, remindAt? }` (`alertPreset` = `TONIGHT`/`WEEKEND`/`DIGEST` for presets, `CUSTOM` + ISO `remindAt` otherwise).
  5. On 2xx: stores `lastSavedLinkId`, adds returned `topicTag` to categories, shows `Saved in "<topic>" · no alert | <preset> reminder | alert <date>`, switches the button to "Saved ✓", and closes the popup after 1.1 s. On error: shows the API `message` (or network explanation for `Failed to fetch`) without closing.
- **Open library** button opens `<apiBase>/library` in a new tab (or switches to the saved link via `/library?link=<id>` when available).
- Known proof: live MV3 test in Chrome saved a link through the popup to the hosted API (status `Saved in "Spring Boot" · no alert.`) and opened the hosted `/library` with zero console errors; the test link was then deleted.

---

## 10. Configuration and Environment Variables

### 10.1 Environment variables

| Variable | Required | Default | Used by | Purpose |
| --- | --- | --- | --- | --- |
| `DB_URL` | default profile | none | `application.properties` | JDBC URL (`jdbc:postgresql://…`); e.g. Supabase pooler port 6543 with `sslmode=require&prepareThreshold=0` |
| `DB_USER` | default profile | none | `application.properties` | PostgreSQL user |
| `DB_PASSWORD` | default profile | none | `application.properties` | PostgreSQL password |
| `PORT` | no | `8080` | `server.port=${PORT:8080}` | HTTP port (Render/Docker inject `PORT`; Azure set to 8080) |
| `JPA_DDL_AUTO` | no | `update` | `application.properties` | Hibernate schema mode (default/Render/Docker); `local` hardcodes `create-drop`; `azure` hardcodes `update` |
| `GEMINI_API_KEY` | no | empty | `linkret.gemini.api-key` | Enables Gemini topic/duration classification; blank → heuristics only |
| `GEMINI_MODEL` | no | `gemini-2.5-flash` | `linkret.gemini.model` | Model name (sanitized to `[A-Za-z0-9._-]+`) |
| `GEMINI_API_BASE` | no | `https://generativelanguage.googleapis.com` | `linkret.gemini.base-url` | Override Gemini base URL (must be http/https) |
| `VAPID_PUBLIC_KEY` | no | empty | `linkret.vapid.public-key` | Base64url VAPID public key; required (with private key) for actual Web Push delivery; also served by `/api/profile/push-config` |
| `VAPID_PRIVATE_KEY` | no | empty | `linkret.vapid.private-key` | Base64url 32-byte P-256 scalar for ES256 VAPID JWT |
| `APP_CORS_ORIGINS` | no | empty | `linkret.cors.allowed-origins` | Comma-separated extra CORS origin patterns for `/api/**` |
| `AZURE_H2_URL` | no | `jdbc:h2:file:/home/linkret;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE` | `application-azure.properties` | Override Azure H2 file JDBC URL |
| `SPRING_PROFILES_ACTIVE` | no | none | Spring Boot | Set to `local` (H2 memory + console) or `azure` (H2 file on `/home`); unset → PostgreSQL profile |
| `JAVA_TOOL_OPTIONS` | no | unset | JVM | On Azure: `-XX:MaxRAMPercentage=65 -XX:+UseSerialGC -XX:TieredStopAtLevel=1` to fit F1 1 GB RAM and speed cold start |
| `WEBSITES_PORT`, `WEBSITES_CONTAINER_START_TIME_LIMIT` | no | Azure settings `8080` / `300` | Azure App Service | Container port and startup grace window for Spring Boot cold start |

`static/config.js` exposes `window.LINKRET_API_BASE = ''` (same-origin). It is a public, non-secret runtime switch: empty means API calls go to the page origin; a full backend URL is only needed if the static files are hosted separately (then also set `APP_CORS_ORIGINS` on the backend).

### 10.2 Spring profiles

| Profile | File | Datasource | JPA | H2 console | Notes |
| --- | --- | --- | --- | --- | --- |
| default (no profile) | `application.properties` | PostgreSQL `${DB_URL}`, `${DB_USER}`, `${DB_PASSWORD}` | `ddl-auto=${JPA_DDL_AUTO:update}`, `open-in-view=false`, `show-sql=false`, `sql.init.mode=never` | disabled | Docker/Render/production PostgreSQL |
| `local` | `application-local.properties` | `jdbc:h2:mem:linkret;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE`, `sa`, empty password | `create-drop` | enabled at `/h2-console` | Zero-config local dev; data lost on restart; clearly flagged as dev-only |
| `azure` | `application-azure.properties` | `jdbc:h2:file:/home/linkret;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE` (or `AZURE_H2_URL`), `sa`, empty password | `update` | disabled | Live Azure F1 single instance; persistent `/home` survives restarts/redeploys |

Gemini/VAPID properties live in the base `application.properties` and therefore apply to all profiles; the `azure` values come from App Service environment variables.

### 10.3 Secrets and safety rules

- Never commit `.env`; `.env.example` lists placeholders only. Real secrets live in App Service settings (or Render dashboard / local environment).
- `/api/profile` returns the stored push subscription JSON; it does not contain VAPID private keys or Gemini keys. `/api/profile/push-config` returns only the public key and a boolean.
- Logs may contain saved-link titles/URLs/push payloads at INFO/WARN (`[PUSH-LOG]`, `[PUSH-FAIL]`) — acceptable for a personal instance; avoid on shared multi-user setups.

---

---

## 11. Build, Run, and Deployment

### 11.1 Prerequisites and build

- JDK 21 (Lombok annotation processing is configured in `maven-compiler-plugin`; on the authoring machine the default JDK was 27, so `JAVA_HOME` was pointed at the installed JDK 21 and Maven 3.9.9 was used). Spring Boot parent `3.5.16`; `jsoup` `1.24.1`; dependencies: `spring-boot-starter-web`, `spring-boot-starter-data-jpa`, `postgresql` (runtime), `h2` (runtime), `lombok` (optional), `jsoup`, `spring-boot-starter-test` (test).
- Build: `mvn clean package` (jar at `target/linkret-0.1.0-SNAPSHOT.jar`; Spring Boot repackage plugin excludes Lombok from the fat jar). Tests: `mvn test` (currently 0 tests — no `src/test` sources exist; CI should add tests before relying on it as a gate).

### 11.2 Run locally

```powershell
# Option A: zero-config H2 in memory (schema create-drop, H2 console at /h2-console)
mvn spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=local"
# or with the built jar:
java -jar target/linkret-0.1.0-SNAPSHOT.jar --spring.profiles.active=local
```

Open `http://localhost:8080/` (landing), `/save`, `/library`, and `GET /api/health` → `{"status":"ok","service":"linkret"}`. The local profile needs no environment variables. Without `--spring.profiles.active=local`, startup requires `DB_URL`, `DB_USER`, `DB_PASSWORD` pointing at PostgreSQL.

### 11.3 Docker / Render free tier

- **Dockerfile** (single container, UI + API): multi-stage `eclipse-temurin:21-jdk-alpine` build stage (installs Maven, `dependency:go-offline`, `mvn clean package -DskipTests`) → `eclipse-temurin:21-jre-alpine` runtime as non-root `linkret` user, copies `target/*.jar` to `/app/app.jar`, `ENV PORT=8080 JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70 -XX:+UseSerialGC"`, exposes 8080, runs `java -jar /app/app.jar`. Uses the default PostgreSQL profile.
- **`render.yaml`** blueprint: free web service `linkret`, `runtime: docker`, `dockerfilePath: ./Dockerfile`, `healthCheckPath: /api/health`, `autoDeploy: true`; prompts for `DB_URL`, `DB_USER`, `DB_PASSWORD` (`sync: false`) and sets `GEMINI_MODEL=gemini-2.5-flash`. Register the blueprint via Render Dashboard → New → Blueprint → select repo → enter database credentials (e.g., free Supabase/Neon PostgreSQL). VAPID keys and `GEMINI_API_KEY` can be added afterwards in the Render dashboard.

### 11.4 Live Azure App Service F1 deployment (current)

Provisioned with Azure for Students (free F1 Linux plan) in `uaenorth`:

| Setting | Value |
| --- | --- |
| Resource group | `linkret-rg` |
| Plan | `linkret-plan` — Linux, SKU `F1` (free), 1 worker |
| Web app | `linkret-java` |
| Runtime | `JAVA:21-java21` |
| URL | `https://linkret-java.azurewebsites.net` |
| Profile | `SPRING_PROFILES_ACTIVE=azure` → persistent H2 file `/home/linkret.mv.db` |
| App settings | `PORT=8080`, `WEBSITES_PORT=8080`, `WEBSITES_CONTAINER_START_TIME_LIMIT=300`, `JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=65 -XX:+UseSerialGC -XX:TieredStopAtLevel=1"`, plus `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (configured) |
| Platform settings | HTTPS Only = On (HTTP → 301 HTTPS), FTPS disabled, minimum TLS 1.2 (actual negotiated TLS 1.3), HTTP/2 enabled |
| Not configured | `GEMINI_API_KEY` (heuristic classification active); `APP_CORS_ORIGINS` (same-origin frontend + extension `chrome-extension://*` pattern needs none) |

**One-command provisioning/redeploy** — `scripts/deploy-azure.ps1` (parameters `-ResourceGroup`, `-Location`, `-PlanName`, `-AppName`, `-JarPath`, `-Runtime`, `-SkipBuild`): checks `az` login, builds with `mvn -q -DskipTests clean package` unless `-SkipBuild`, creates resource group/plan/app if missing, applies HTTPS-only, disables FTPS, sets min TLS 1.2 and HTTP/2, sets app settings (copying `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `APP_CORS_ORIGINS` from the local environment when present), and runs `az webapp deploy --src-path <jar> --type jar --restart true`.

**Direct redeploy (current jar, no source changes)**:

```powershell
az webapp deploy -g linkret-rg -n linkret-java --src-path 'target\linkret-0.1.0-SNAPSHOT.jar' --type jar --restart true
```

**F1 free-tier behavior and caveats**

- No "Always On": the app unloads after idle and cold-starts on the next request (measured ~42 s during verification; mitigated by the JVM flags above and startup time limit 300 s).
- CPU quota ~60 minutes/day, 1 GB RAM, single instance — fine for personal use; if the quota is exhausted the app is throttled until the next day.
- Scheduled alerts/digests only fire while the instance is awake; a sleeping app will not trigger reminders until the next request wakes it (the 30 s scheduler then catches up due links/digests in their window).
- Delete the resource group (`az group delete -n linkret-rg`) to stop everything; an unrelated `escaperoom-mvj` app exists in a different resource group and was not touched.

### 11.5 After-deployment smoke checks

1. `GET /api/health` → 200 `{"status":"ok","service":"linkret"}`.
2. `GET /` , `/save`, `/library` → 200 HTML; `/config.js`, `/app.js`, `/styles.css`, `/sw.js`, `/manifest.json` → 200.
3. `GET /api/profile/push-config` → `configured` reflects VAPID settings (live: `true`).
4. Create/patch/snooze/done/delete a link, update/restore profile, restart the app and re-read to verify persistence.
5. Verify `http://` redirects to `https://` (301).

---

## 12. Verification and Test Evidence

All checks below were executed during the work; nothing in this section is aspirational.

### 12.1 Live deployment checks (Azure F1)

- Provisioned resource group/plan/app and deployed the jar; first request succeeded after cold start; warm requests fast.
- `GET` 200 on `/`, `/save`, `/library`, `/config.js`, `/sw.js`, `/manifest.json`, `/app.js`, `/styles.css`, `/api/health`, `/api/profile/push-config`; HTTP → 301 HTTPS redirect confirmed.
- `/api/health` body `{"service":"linkret","status":"ok"}`; `/api/profile/push-config` `configured=true` with an 87-character public key.
- Cold-start test passed (~42 s to first 200 after idle stop).
- Azure log stream inspected: clean startup (`Started LinkRetApplication`), clean shutdown, no `ERROR`/exception stack traces (single regex hit was an INFO enrichment skip for a synthetic test URL).

### 12.2 Live API end-to-end tests

- Created links via `POST /api/links` (201), read grouped library via `GET /api/links/library`, edited via `PATCH /api/links/{id}`, snoozed via `PATCH /api/links/{id}/snooze?days=1`, marked done via `PATCH /api/links/{id}/done`, deleted via `DELETE /api/links/{id}` (204, then GET/DELETE 404).
- Updated profile via `PUT /api/profile` and restored defaults.
- Restart persistence: wrote data, restarted the app (`az webapp restart`), re-read through the API and confirmed data survived in `/home/linkret.mv.db`.
- Cleanup: live library returned to empty `{}`; profile defaults restored (`20:00`, `SUN`, `Asia/Kolkata`, `demo@linkret.local`); live re-check confirmed health 200, push-config `configured=true`, defaults intact.

### 12.3 Browser E2E (desktop and mobile)

- Desktop and mobile viewport runs (390×844) using browser automation against the live site: landing, save flow, library list/edit/settings interactions verified; zero console errors, zero uncaught page exceptions, zero failed requests; mobile layout showed zero horizontal overflow.
- Save → edit → snooze → done/delete paths in the UI exercised against the live API.

### 12.4 Chrome MV3 extension live test

- Updated extension defaults to the live URL and verified in Chrome: popup loads active tab, save succeeds to `https://linkret-java.azurewebsites.net/api/links`, status shows `Saved in "Spring Boot" · no alert.`, "Open library" opens the live `/library`; zero console errors; test link deleted afterwards.
- `node --check extension/popup.js` and `static/app.js` passed; extension and web manifests parsed as valid JSON.

### 12.5 Build, syntax, and script checks

- `mvn -q test` exited 0 (note: 0 tests exist because `src/test` has no sources).
- `node --check` passed for `extension/popup.js` and `src/main/resources/static/app.js`.
- `scripts/deploy-azure.ps1` parsed with 0 PowerShell syntax errors.
- `mvn clean package` produced `target/linkret-0.1.0-SNAPSHOT.jar`, the artifact deployed to Azure.

### 12.6 Documentation and repository state

- Deployment/config docs aligned with live setup: `.env.example`, `README.md`, `AGENTS.md`, `render.yaml`, `Dockerfile`, `config.js`, extension files, `scripts/deploy-azure.ps1`, `application-azure.properties`.
- `PROJECT_DESCRIPTION.md` (this document) written to capture the complete project.
- Local git commits created on `main` (`6eef496`, `ccc8d9d`, `6fcc932` plus the documentation commit). See Section 13.4 for the push limitation (GitHub 403).

---

---

## 13. Work Performed (Chronological Record)

### 13.1 Initial build (earlier commits)

- Created the Maven Spring Boot 3.5.16 / Java 21 project (`com.linkret:linkret:0.1.0-SNAPSHOT`).
- Built the domain model (`Link`, `Alert`, `UserProfile`, enums `LinkStatus`, `AlertType`), Spring Data repositories, DTO records, `LinkService`, `ProfileService`, `LinkController`, `ProfileController`, `HealthController`, `GlobalExceptionHandler`, `PageController`, `AsyncConfig`, `WebConfig`, `SecurityHeadersFilter`.
- Built async enrichment: Jsoup scraping (OG/Twitter title + image, YouTube thumbnail derivation, SSRF guard), optional Gemini classification, Java-keyword heuristics, and `LinkEnrichmentWriter` for conflict-free updates.
- Built `AlertScheduler` (time-based reminders + weekly/daily digest bundling with dedupe and 5-link cap) and in-house `PushNotificationService` (RFC 8291/8188 aes128gcm encryption, ES256 VAPID JWT, JDK `HttpClient`).
- Built the three-page vanilla PWA (`index.html`, `save.html`, `library.html`, shared `app.js` and `styles.css`), service worker, manifest (shortcuts + Web Share Target), Java SVG illustrations, icons and OG image, plus the MV3 Chrome extension (`extension/`).
- Added PostgreSQL default profile, local H2 profile, `schema.sql` reference, Dockerfile, `render.yaml`, `.env.example`, `README.md`, `AGENTS.md`.

### 13.2 Azure free-tier deployment and end-to-end verification

- Selected Azure App Service Linux F1 (free) with the `azure` profile (persistent H2 file on `/home`) so no external database account is needed; created `application-azure.properties`, `scripts/deploy-azure.ps1`, and updated `AGENTS.md`, `README.md`, `.env.example` to document all three profiles.
- Provisioned `linkret-rg` / `linkret-plan` / `linkret-java` in `uaenorth`; enforced HTTPS-only, disabled FTPS, min TLS 1.2, HTTP/2; set `SPRING_PROFILES_ACTIVE=azure`, port/startup settings, F1-tuned `JAVA_TOOL_OPTIONS`, and VAPID keys (configured) as App Service settings.
- Deployed the jar, verified static pages/API/security headers, cold start (~42 s), log cleanliness, live CRUD + profile E2E, and persistence across an app restart; cleaned up all test data.
- Ran desktop and mobile (390×844) browser E2E against the live site (zero console errors/exceptions/failed requests, no horizontal overflow).
- Updated the Chrome extension to target the live URL by default with optional host permissions for custom API bases; tested it live in Chrome (save + open library); cleaned up the test link.
- Ran `mvn -q test` (exit 0, 0 tests), `node --check` on the extension and frontend JS, JSON validation of manifests, and PowerShell syntax validation of the deploy script.
- Committed all deployment/config/extension/doc changes locally as `6fcc932` ("Add Azure F1 deployment profile and point extension at hosted app") on `main`.

### 13.3 Exhaustive project documentation

- Re-inspected the complete source tree (all frontend HTML/CSS/JS, backend Java, PWA files, extension, deployment configs, docs) and wrote this `PROJECT_DESCRIPTION.md` covering product, live deployment, architecture, frontend, PWA, backend, API reference, data model, extension, configuration, build/deploy, verification, work log, limitations, and file map.
- Added a reference to this document from `README.md`.
- Committed the documentation locally on `main`.

### 13.4 Git and push limitation

- Remote `origin` is `https://github.com/meghanasp-11/linkert.git`, branch `main`.
- `git push` was attempted from the authoring environment and rejected by GitHub with HTTP 403 (`Permission to meghanasp-11/linkert.git denied to Nareshm03`); the authenticated `gh` account (`Nareshm03`) has pull-only access. Commits therefore exist **locally only** and have not been pushed. Pushing requires credentials with write access to that repository (or adding a different remote). This is an access limitation, not a code problem.

---

## 14. Known Limitations and Notes

1. **No authentication or multi-user support** — one shared default profile (`demo@linkret.local`); anyone with the URL can read/write links, profile settings and the push subscription. Acceptable for a personal tool; required before shared or sensitive use.
2. **Self-hosted Web Push implementation** — encryption/VAPID are implemented on JDK primitives and verified only structurally here (subscription storage, push-config, no live browser push receipt was exercised end-to-end). The VAPID `sub` claim is hard-coded to `mailto:admin@linkret.local`; real push services may prefer a contact matching the deployment. Invalid subscriptions fail gracefully at push time and are logged as `[PUSH-FAIL]`.
3. **No test sources** — `mvn test` runs zero tests; verification was performed manually/live. Adding automated unit + MockMvc + scheduler tests is the highest-value next step.
4. **F1 free-tier scheduling** — the scheduler runs only while the Azure app is awake; without Always On, due alerts and digests are dispatched on the next wake-up (time-based alerts catch up; digests only fire inside the 20-minute local window after `digestTime`, so a digest missed entirely while asleep is skipped for that day). Render free Docker instances may also sleep on idle.
5. **Azure F1 H2 storage is single-instance** — do not scale out or add deployment slots against the H2 file; use the PostgreSQL default profile for multi-instance.
6. **Residual SSRF nuance** — Jsoup follows redirects without re-checking the redirect target against `isSafeRemoteUrl`; DNS resolution and connection are separate steps. The guard blocks direct localhost/private/link-local/metadata-style hosts and the impact is limited to stored metadata/thumbnail for a single-user app, but it is not a complete SSRF defense.
7. **Gemini key unset on live Azure** — the live classifier uses heuristics (topics/durations still filled). Setting `GEMINI_API_KEY` in App Service settings enables Gemini with no code change.
8. **Enrichment can overwrite an explicit `General` topic** — `LinkEnrichmentWriter` replaces `topicTag` when it is blank or `General`; only non-`General` topics are treated as user-locked. This is intentional but worth knowing.
9. **`schema.sql` drift** — the reference script lacks `alert_preset`; it is never auto-executed. Update it or remove it if the project moves to script-managed migrations (Flyway/Liquibase).
10. **Push payloads in logs** — when VAPID keys/subscriptions are absent or delivery fails, payload excerpts are logged at INFO/WARN; consider redacting on shared deployments.
11. **`/api/links/{id}/remind` body parsing** — the controller reads a `Map<String,String>` and parses the instant manually, producing specific 400 messages; non-string JSON values yield a generic malformed-body error.
12. **GitHub push blocked** — see Section 13.4; documentation and code commits are local until write access is available.

---

## 15. Repository File Map

```text
D:\Projects\linkert\
├── pom.xml                              # Maven build (Spring Boot 3.5.16, Java 21, Jsoup 1.24.1, Lombok, PostgreSQL + H2 runtime)
├── README.md                            # Project overview, pages, quick start, deployment, link to this document
├── PROJECT_DESCRIPTION.md               # This exhaustive project description
├── AGENTS.md                            # Contributor context, conventions, folder structure, 5-step plan
├── .env.example                         # Environment variable template (placeholders only)
├── .gitignore                           # Java/Maven/env/IDE ignores
├── .dockerignore                        # Docker build context excludes
├── Dockerfile                           # Multi-stage Docker build (UI + API in one container, non-root)
├── render.yaml                          # Render free Docker web service blueprint
├── scripts/deploy-azure.ps1             # Azure F1 provisioning + jar deploy script
├── extension/                           # Chrome Manifest V3 quick-save extension
│   ├── manifest.json                    # MV3 manifest v0.2.0 (action popup, storage, host + optional host permissions)
│   ├── popup.html                       # Popup UI markup
│   ├── popup.css                        # Popup styling (384 lines)
│   ├── popup.js                         # Popup logic: categories, timers, API calls, permissions (707 lines)
│   └── icon-16.png, icon-32.png, icon-48.png, icon-128.png
└── src/
    └── main/
        ├── java/com/linkret/
        │   ├── LinkRetApplication.java          # @SpringBootApplication @EnableAsync @EnableScheduling
        │   ├── config/
        │   │   ├── AsyncConfig.java             # enrichmentExecutor (core 2, max 4, queue 100)
        │   │   ├── SecurityHeadersFilter.java   # CSP + security headers
        │   │   └── WebConfig.java               # CORS for /api/**
        │   ├── controller/
        │   │   ├── HealthController.java        # GET /api/health
        │   │   ├── LinkController.java          # /api/links CRUD + due/mood/library/snooze/done/remind
        │   │   ├── ProfileController.java       # /api/profile + push-config + push-subscription
        │   │   ├── PageController.java          # forwards /save, /library to static HTML
        │   │   ├── GlobalExceptionHandler.java  # uniform ErrorResponse JSON
        │   │   └── dto/                         # CreateLinkRequest, UpdateLinkRequest, UpdateProfileRequest,
        │   │                                    # PushSubscriptionRequest, ErrorResponse (records)
        │   ├── model/
        │   │   ├── Link.java, Alert.java, UserProfile.java
        │   │   └── LinkStatus.java, AlertType.java
        │   ├── repository/
        │   │   ├── LinkRepository.java, AlertRepository.java, UserProfileRepository.java
        │   ├── scheduler/
        │   │   └── AlertScheduler.java          # @Scheduled(fixedRate=30000) time alerts + digests
        │   └── service/
        │       ├── LinkService.java             # validation, presets, CRUD, snooze, grouping
        │       ├── ProfileService.java          # default profile, digest days/timezone validation, push subscription
        │       ├── EnrichmentService.java       # @Async Jsoup scrape + Gemini + heuristics + SSRF guard
        │       ├── LinkEnrichmentWriter.java    # isolated enrichment-column update
        │       ├── PushNotificationService.java # VAPID JWT + aes128gcm Web Push over HttpClient
        │       └── ResourceNotFoundException.java
        └── resources/
            ├── application.properties           # Default PostgreSQL + env bindings
            ├── application-local.properties     # H2 in-memory, create-drop, H2 console
            ├── application-azure.properties     # H2 file /home/linkret, update, console off
            ├── schema.sql                       # Reference PostgreSQL schema (not executed)
            └── static/                          # PWA served at /
                ├── index.html                   # Landing (hero, Java code lab, stats, digest preview, alert preview)
                ├── save.html                    # Save page (URL/note/topic/timers, starter links, shelf)
                ├── library.html                 # Library page + edit link & settings modals
                ├── app.js                       # Shared runtime (2094 lines)
                ├── styles.css                   # Java-themed design system (3540 lines)
                ├── config.js                    # window.LINKRET_API_BASE
                ├── sw.js                        # Service worker (cache linkret-shell-v7, push, offline shell)
                ├── manifest.json                # PWA manifest (shortcuts, share_target)
                ├── favicon-32.png, og-image.png
                ├── icons/ (icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png)
                └── images/ (hero-java-coffee.svg, hero-java-desk.svg)
```

Tracked files: 60+ (all of the above; this document is added in the documentation commit). No `src/test` sources exist. Test scripts/screenshots used during live verification live outside the repo in the session temp directory.

---

## 16. Quick Reference

- **Live app**: https://linkret-java.azurewebsites.net — pages `/`, `/save`, `/library`; health `/api/health`.
- **Local dev**: `mvn spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=local"` → http://localhost:8080 (H2 in-memory, console `/h2-console`).
- **Build**: `mvn clean package` → `target/linkret-0.1.0-SNAPSHOT.jar` (JDK 21 required; Lombok annotation processor configured).
- **Deploy to Azure**: `az webapp deploy -g linkret-rg -n linkret-java --src-path 'target\linkret-0.1.0-SNAPSHOT.jar' --type jar --restart true` (or `scripts/deploy-azure.ps1` for full provisioning).
- **Azure profile essentials**: `SPRING_PROFILES_ACTIVE=azure`, `PORT=8080`, `WEBSITES_PORT=8080`, `WEBSITES_CONTAINER_START_TIME_LIMIT=300`, `JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=65 -XX:+UseSerialGC -XX:TieredStopAtLevel=1"`, optional `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `APP_CORS_ORIGINS`, `AZURE_H2_URL`.
- **Key endpoints**: `POST /api/links`; `GET /api/links/library`; `GET /api/links/due`; `GET /api/links/mood?maxMins=10`; `PATCH /api/links/{id}`; `PATCH /api/links/{id}/remind`; `PATCH /api/links/{id}/snooze?days=2`; `PATCH /api/links/{id}/done`; `DELETE /api/links/{id}`; `GET/PUT /api/profile`; `GET /api/profile/push-config`; `POST /api/profile/push-subscription`; `GET /api/health`.
- **Reminder presets**: `NONE`, `TONIGHT` (20:00 local), `WEEKEND` (Sat 10:00 local), `DIGEST`, `CUSTOM` (+ `remindAt`).
- **Chrome extension**: load `extension/` unpacked in Chrome (chrome://extensions → Developer mode → Load unpacked); defaults to the live URL.
- **Known access issue**: local commits are not pushed (GitHub 403 for `Nareshm03`); see Section 13.4.

