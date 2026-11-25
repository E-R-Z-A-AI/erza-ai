# Web app

The web app in `web/src` is a React single-page app served by the bridge; it holds no secrets of its own and every piece of data comes from the bridge's `/api` routes.

## Layout of web/src

| Path | Role |
| --- | --- |
| `main.tsx` | Mounts `App` in `StrictMode` and imports `styles.css`. Nothing else. |
| `app/` | The shell: routing, rail, phone tab bar, command palette, view registry, preferences. |
| `shared/` | Code every screen uses: API client, request hooks, UI primitives, status words, formatting. |
| `features/` | One folder per screen or capability (table below). |
| `styles.css` | Tailwind import, design tokens, base and component CSS. |

## The shell

`app/App.tsx` is the composition root. It owns five things.

- **Route state.** `parseHash` reads `window.location.hash` and a `hashchange` listener updates it. The address is `#/<view>/<projectId>`, and a screen may add its own segments after that (the Harness screen uses `#/harness/<project>/<tab>/<record>`). The Guide is the exception: `#/guide/<page>#<heading>`, with no project.
- **Project and health data.** It loads `/api/projects` and `/api/health` with `useResource` and passes them to screens in a `ViewContext` (defined in `app/views.tsx`). The selected project is kept in the address and, as a fallback, in `localStorage` under `acc-project`.
- **Fallbacks.** A project screen with no project shows Home. A screen the project kind does not serve (`kinds` in the view definition) shows Overview. A project screen opened on the personal space shows the Personal screen. A global screen the bridge has switched off (`shown`, used by the Field trial screen with `health.trial`) shows Home.
- **Screen counts.** Each time the shown screen changes it posts the screen's id to `POST /api/usage/view` and ignores a failure; the bridge counts it per day (see the `usage-counter` feature in [Server features](server-features.md)).
- **Chrome.** Skip link, `Toaster`, `Notifier`, `VoiceHost`, `ShortcutsSheet`, `CommandPalette`, `BridgeBanner`, a mobile drawer that traps focus, and an error boundary plus `Suspense` around the screen.

The other shell files:

| File | What it does |
| --- | --- |
| `app/views.tsx` | The `VIEWS` registry, `NAV_GROUPS`, lazy loading of each screen, the `MOVED` table for old addresses, `serves` and `switchedOn`. |
| `app/Rail.tsx` | The desktop sidebar and the drawer: groups, project switcher, theme buttons, compact mode. |
| `app/TabBar.tsx` | The phone bottom bar: Chat, Inbox, Sessions (with the running count), Projects, Team, More. Settings and every other screen are behind More. |
| `app/CommandPalette.tsx` | Ctrl+K search over screens, projects, conversations, memories, skills and guide pages; it also hosts `AskErza`. |
| `app/ShortcutsSheet.tsx` | The `?` sheet; `/` focuses the screen's `input[data-search]`. |
| `app/BridgeBanner.tsx` | Polls `/api/health`; says when the bridge is gone (status 0) or restarted (401) and reconnects without a reload. |
| `app/keys.ts` | `typing()` (a key pressed in a field is not a shortcut) and the palette open event. |
| `app/preferences.ts` | Theme (`system`, `light`, `dark`) and guarded `localStorage` helpers. |
| `app/useScrollMemory.ts` | Restores each screen's scroll position when it comes back. |

Every screen except Home is loaded with `React.lazy`. `preloadScreens` fetches the rest once the page is idle.

## Views

`VIEW_IDS` in `contracts/api.ts` lists the screens the assistant may propose opening. `VIEWS` in `app/views.tsx` is what the shell renders. They differ in one id: `tasks` is in `VIEW_IDS` but has no entry in `VIEWS`; `MOVED` redirects `#/tasks/...` to the Tasks tab of Harness.

Project-scoped views have `needsProject: true` and are rendered keyed by the project, so nothing a screen holds survives a project switch. Global views have `needsProject: false` and a rail group. A global view may still receive the current project as a prop.

| View id | Feature folder | Scope | What it is |
| --- | --- | --- | --- |
| `home` | `home` | global (Today) | Landing screen: ERZA portrait, Ask ERZA, attention list, getting started, usage. |
| `inbox` | `inbox` | global (Today) | Things waiting for the person: approvals, ended sessions, drafts, health items. |
| `dashboard` | `dashboard` | global (Today) | Cross-project figures and charts. |
| `personal` | `personal` | global (You) | The personal space. |
| `memory` | `memory` | global (You) | Memory entries, proposals, profile. |
| `projects` | `projects` | global (Work) | Register, create and discover projects. |
| `skills` | `skills` | global (Capabilities) | Skills and skill sets. |
| `packs` | `packs` | global (Capabilities) | Skill packs. |
| `mcp` | `mcp` | global (Capabilities) | MCP connections. |
| `agents` | `agents` | global (Capabilities) | Agent profiles and setup. |
| `models` | `models` | global (Capabilities) | Model providers and roles. |
| `schedules` | `schedules` | global (Automation) | Scheduled runs. |
| `activity` | `audit` | global (System) | The audit log. |
| `settings` | `settings` | global (System) | Settings and appearance. |
| `guide` | `guide` | global (System) | The in-app guide; no project in its address. |
| `trial` | `trial` | global (System) | Field trial; shown only when `health.trial` is true. |
| `overview` | `overview`, `projects` | project | Overview of a software project; for a `general` project it renders `ProjectBrief` instead. |
| `harness` | `harness`, `tasks` | project, `kinds: ['software']` | What agents record under `.agents/`, in tabs (specs, tasks, decisions, handoffs, lessons, more). |
| `kit` | `harness`, `overview` | project, `kinds: ['software']` | The Agent Harness Kit in the project; see [The Harness Kit integration](harness-kit.md). |
| `sessions` | `sessions` | project | Conversations with agents. |
| `knowledge` | `knowledge` | project | Search and the knowledge map. |
| `artifacts` | `artifacts` | project | Files agents produced. |

The rail groups are Today, You, Work, Capabilities, Automation and System; project screens sit under Work beside the project.

## Features

Each folder under `web/src/features` exposes its public surface through `index.ts`.

| Folder | What it holds |
| --- | --- |
| `agents` | Agents screen: profiles, program and service setup, tool tests. |
| `artifacts` | Artifacts screen: list, reader, previews, review. |
| `assistant` | Ask ERZA (`AskErza.tsx`) and the rule for which proposals voice may confirm. |
| `audit` | Activity screen over the audit log. |
| `dashboard` | Dashboard screen, charts, brief panel. Its Kit tab renders `KitNumbersPanel` from `kit-numbers`. |
| `documents` | `DocumentsAsk`: the Knowledge screen's "Ask documents" tab. Shows how many documents and passages are indexed and when, reads again on request (polling while a pass runs, every `settings.operationPollMs`), disables the question buttons before the first read, and offers "Answer" (`POST /api/documents/ask`) and "Passages only" (`POST /api/documents/search`). The hits show file, page or page range and section; the answer marks the passages it cites, and a note says whether the cross-encoder re-ordered them. Files left out are listed with the reason. Text is wrapped in `Bidi`, so Arabic and English mix correctly. |
| `guide` | Guide screen: page list, search, outline, hash addresses. |
| `harness` | Harness screen (`HarnessView`) and Kit screen (`KitView`). |
| `home` | Home screen, ERZA portrait, notifier, getting started. |
| `inbox` | Inbox screen and the inbox store used by the rail and tab bar. |
| `isolation` | Reviewing changes made in isolated worktrees, orphan worktrees. |
| `kit-numbers` | `KitNumbersPanel` (per project: the kit's counts, git counts beside the baseline, costed sessions, the weekly report) and `DocDraftReview` (a drafted doc change with a line diff, Apply and Reject; opened inside an Inbox item). `lineDiff.ts` makes the diff. See [The Harness Kit integration](harness-kit.md). |
| `knowledge` | Knowledge screen, search, index status, the map, and a tab that mounts `documents`. |
| `mcp` | MCP screen. |
| `memory` | Memory screen. |
| `models` | Models screen: providers, keys, downloads. |
| `overview` | Overview screen, findings, and the kit install/update panel (`KitPanel`). |
| `packs` | Packs screen. |
| `personal` | Personal screen. |
| `projects` | Projects screen, project brief, folder picker. |
| `restore` | Restore points and putting back a file. |
| `schedules` | Schedules screen. |
| `session-search` | Search across session messages. |
| `sessions` | Sessions screen: conversation, composer, approvals, queue; `SessionEvidence` shows the verdicts, the files changed, and whether a check ran after the last change (and whether the kit or the session ran it). |
| `settings` | Settings screen. |
| `skills` | Skills screen and the skill pickers used in sessions. |
| `tasks` | Task list and detail; rendered inside Harness (`TasksView` with `embedded`). |
| `team` | Team panel and toggle. |
| `trial` | Field trial screen. |
| `update` | Update and restart flow, rail update notice. |
| `user-harness` | The user-level harness section. |
| `voice` | Push-to-talk, speech, ERZA state. |
| `what-runs` | The "What runs here" panel on Overview and the notice above the new-chat box (accept, or start in study mode). |

### Architecture test

`tests/unit/architecture.test.ts` scans every `.ts` and `.tsx` file under `server/src` and `web/src` and fails on these web rules:

- A feature may import another feature only through that feature's `index.ts`.
- Features may not depend on each other in a cycle.
- Files in `web/src/shared` may not import from `features/` or `app/`.
- Features may not import `web/src/app/`. The shell imports features, never the reverse, which is why `ViewContext` is passed in as props.
- No file under `web/src` may contain the string `'claude'` or `'codex'` in quotes; the web app learns provider differences from the bridge.

`app/` itself is not a feature, so `views.tsx` may import a file inside a feature directly (it does for `features/inbox/InboxView.tsx`).

## Shared code

### API client

`shared/api.ts` reads the token once from `<meta name="acc-token">` and sends it as `x-acc-token` on every request.

- `api(path, { method, body, signal })` sends and receives JSON. It throws `ApiError`; status 0 means the bridge could not be reached, and any other status carries the bridge's `error` text.
- `upload(path, blob)` posts a raw body with its own content type (used for recorded audio).
- During `pagehide` requests are sent with `keepalive` so a closing page does not drop them.
- `streamSession(id, after, onEvents, signal)` reads `GET /api/sessions/:id/stream?after=<seq>` as NDJSON through `fetch`, because `EventSource` cannot send a header. `shared/ndjson.ts` splits the buffer into lines (`takeLines`) and parses each (`parseEventLine`), which drops blank lines, bad JSON, `ping` lines and anything without a numeric `seq`. Events are delivered one batch per network chunk. `features/sessions/SessionDetail.tsx` loads the session first, then streams from the last seen `seq` while the session is active.

### Request and state hooks

| Module | Behaviour |
| --- | --- |
| `shared/useResource.ts` | `useResource(path)` returns `data`, `error`, `reload`, `replace`. Keeps a small in-memory cache (`settings.resourceCacheEntries`), aborts a superseded request, never shows an answer for a path other than the current one, keeps old data beside a refresh error. A `null` path means no request. |
| `shared/useKept.ts` | `useState` whose value survives leaving the screen for this page load; `keep` presets it from another screen. |
| `shared/draft.ts` | Unsent text and one-shot hand-overs between screens (open this session next, add text to the next message, land on a message, focus an item), stored in `sessionStorage` with `acc-draft:` keys. Failure to store is silent. |
| `shared/toast.tsx` | `toast()` and `toastError()`, optional `undo` and held-back `commit`; `Toaster` renders them. |
| `shared/settings.ts` | Web tunables, read from build-time `VITE_ACC_*` variables with typed defaults in one place; a few can be overridden per browser (`acc-settings` in `localStorage`), such as toast time and the voice shortcut. |
| `shared/ErrorBoundary.tsx` | Per-screen error boundary used by the shell. |

### Design tokens and UI primitives

Tokens are CSS variables in `styles.css`: `:root` holds the light theme, `[data-theme="dark"]` the dark one, and `@theme inline` maps them to Tailwind colour names. `useTheme` sets `data-theme` on `<html>`. The rail stays dark in both themes. Token groups: rail colours, surface (`ground`, `paper`, `raised`, `sunk`), text (`ink`, `muted`, `faint`), state colours (`ok`, `bad`, `warn`, `live`, `neutral`, each with a soft variant), `line-*` project colours, `chart-*`, type sizes by role (`--text-label` to `--text-page`), radii, shadows, layout widths and fonts (Sora for display, loaded from `web/public/fonts`).

`shared/ui.tsx` holds the primitives screens compose: `Button`, `Notice`, `Panel`, `PageHeader`, `Tabs`, `Dialog`, `Popover`, `Details`, `Facts`, `Skeleton`, `Pending`, `EmptyState`, `SearchInput`, `Filter`, `DetailPanel`, `Strip`, `Bay`, `Tracing`, `ProjectMark`, `PathText`, `Bidi`, `When`, `HelpLink` and the `INPUT` and `TEXTAREA` class strings.

Status and wording are centralised:

- `shared/status.ts` maps each status value to a `StateLook` (label, tone, icon). It covers `Status`, `SessionStatus` and artifact origin, and exports tone class maps. A key the map does not know goes through `lookOf`, which shows it as itself, marked unknown.
- `shared/words.ts` fixes one plain word per idea (Test it, Trust it, Turn on, Details, Give consent and so on) so every screen says the same thing.
- `shared/format.ts` formats times (`when`, `exactly`), durations, paths, plurals and byte sizes.

## Arabic and right-to-left text

Text written by a person or found in a repository can be Arabic, English or a mix, so direction follows the text, not the page.

- `shared/direction.ts` `scriptDir` counts words in Arabic, Hebrew, Syriac or Thaana script against other letters and returns `rtl`, `ltr` or `auto` when tied. This fixes the case where an English sentence starting with one Arabic word would take its direction from that word.
- `Bidi` in `shared/ui.tsx` applies `scriptDir` to a one-line string and renders the `bidi` CSS class (`unicode-bidi: plaintext`). With `line`, it uses `bidi-line`, which keeps the text at the interface's start edge.
- Inputs use `dir="auto"` with the `bidi` class; paths, URLs and code use `dir="ltr"`.
- Layout uses logical properties (`ms-auto`, `start-3`, `ps-7`). The drawer animation has an RTL variant in `styles.css`.
- The font stacks list Noto Sans Arabic and Segoe UI Arabic as fallbacks.
- Speech picks Arabic or English from the text (see Voice below).

## Hash routing example: the Guide

`features/guide/GuideView.tsx` keeps its own address handling in `features/guide/links.ts`.

- `readAddress(hash)` parses `#/guide/<slug>#<heading>` into a slug and an anchor; `addressOf(slug, anchor)` builds one.
- `GuideView` listens to `hashchange`, loads `/api/guide` (the page list) and `/api/guide/<slug>` (one page), and scrolls to the anchor after the page loads. With no slug it opens `GUIDE_START` (`getting-started`).
- `guideLinks(page, pages)` rewrites markdown links in a page: a link to another docs file becomes a guide address, an `https` link stays, a link to a file outside the guide list becomes plain text, and images under `assets/` are served from `/guide-assets/`.
- Search first fetches every page once, then matches in the browser (`features/guide/search.ts`).
- `features/guide/outline.ts` builds the in-page outline; `shared/slug.ts` `headingSlug` and `shared/Markdown.tsx` produce the heading ids the anchors point at.

The shell reads the guide hash too: `parseHash` returns the Guide with no project, and `HelpTopic` makes each screen's "?" link open the guide page named after its view id.

## Ask ERZA

`features/assistant/AskErza.tsx` is the quick assistant box, used on Home and inside the command palette. The bridge side is `server/src/features/assistant`.

| Step | Request |
| --- | --- |
| Ask | `POST /api/assistant/route` with `{ text, projectId }`. The answer is an `AssistantRouteResponse` (see `contracts/api.ts`): a decision, plus either an `answer` with sources, a `proposal`, or a `choice` between projects. |
| Confirm | `POST /api/assistant/proposals/:id/confirm` returns an `AssistantOutcome`. |
| Reject | `POST /api/assistant/proposals/:id/reject`. |

`ASSISTANT_ROUTES` is `answer`, `session`, `skill`, `schedule`, `open`. Only `answer` runs on its own; the rest wait as a proposal that expires and that the person confirms. After a confirm the web app opens the session (`openSessionNext` then Sessions) or the screen (`focusNext` then `go`). If two projects fit, the box shows buttons and asks again with the chosen project.

`features/assistant/voiceSafe.ts` lists the routes that may be confirmed by saying yes. A route the server adds later is not voice-confirmable until it is added there.

## Voice

`features/voice` has three jobs.

**Push-to-talk.** `VoiceHost` is mounted once by the shell. Holding the shortcut (`settings.voiceShortcut`; `shortcut.ts` parses it and requires Ctrl, Alt or Meta so the key keeps working in text) emits `acc-voice-open`, which opens the palette in ask mode, and records with `MediaRecorder` (`recorder.ts`). Releasing the key, a blur or the time limit stops it; Escape cancels. A hold shorter than `settings.voiceMinHoldMs` is ignored. The audio is posted to `POST /api/voice/transcribe` (the bridge's local speech-to-text), and the text is emitted as `acc-voice-text`, which `AskErza` receives when mounted with `voice`. While a proposal is pending, a spoken yes or no (`confirm.ts`, English and Arabic words) confirms or rejects it if the route is voice-safe.

**Speech output.** `speech.ts` reads text with the browser's `speechSynthesis`, in chunks (`speechText.ts` cuts at sentence ends), picks an Arabic or English voice by script, and reports `spoken`, `unsupported` or `no-arabic-voice`. `prefs.ts` stores the "speak answers" switch in `localStorage`; `SpeakControls` is the toggle.

**ERZA state.** `erzaState.ts` is a small shared store with the states `idle`, `listening`, `thinking`, `speaking`. Code calls `holdErza(flag)` (or `useErzaHold`) and releases it later; the state is derived with listening above speaking above thinking. `erzaPulse.level` is a plain field the portrait reads every frame. `useErzaState` subscribes React components.

## The ERZA portrait (WebGL2)

`features/home/ErzaPortrait.tsx` draws the portrait on Home (not on a phone-sized screen) with `features/home/erzaGl.ts` as the renderer and `shared/gl.ts` for shader program and uniform helpers (the knowledge map's shape view shares them).

- The still image (`portrait.webp`) paints first. The canvas takes over once the particle data (`particles.bin`), the still and the hair maps (`hair.png`) have loaded and `createRenderer` succeeds. If WebGL2 or loading fails, or the context is lost, the still image stays.
- The renderer warps the drawing by the hair maps (sway, gusts, breath) and draws the particles as one point batch. Blink, breath, and the listening, thinking and speaking levels come from `erzaState` and `erzaPulse`.
- It draws at `settings.erzaFps`, pauses when hidden or scrolled away, and is still under `prefers-reduced-motion`.
- Asset locations and every timing and amplitude are `settings.erza*` values from `shared/settings.ts` (`VITE_ACC_ERZA_*` at build time).

The assets in `web/public/erza` (`portrait.webp`, `hair.png`, `particles.bin`, `mark.webp`) are generated by `scripts/build-erza-portrait.py` (Python 3, Pillow, numpy) from `design/erza-reference.png`, which the script says is local only and not in the repository. The script's header documents the `particles.bin` format (7 bytes per particle) and the hair map channels, and `ErzaPortrait.tsx` reads the same layout. `mark.webp` is also the rail emblem and the favicon.

## How the build serves it

| Mode | How |
| --- | --- |
| Production | `npm run build` runs `vite build --config web/vite.config.ts` into `web/dist` (`ACC_WEB_DIST` overrides the folder the bridge reads). The bridge registers `app.get('*', webShell(config, token))` last, after the `/api` routes. |
| Development | `npm run dev` runs `scripts/dev.mjs`: the bridge (restarting on change, `ACC_NO_OPEN=1`) and the Vite dev server together. Vite listens on `127.0.0.1` at `ACC_DEV_PORT` (strict port) and proxies `/api` to the bridge. |

`server/src/web-shell.ts` serves a built file when the path names one under `webDist` (checked with `resolveInside`), otherwise `index.html`. It serves nothing to a browser that holds no pairing cookie except a short page telling the person to run `erza open`. The page sends the cookie with `credentials: 'same-origin'` (`web/src/shared/api.ts`). A pairing that has expired gets 401, which `BridgeBanner` reports as "restarted".

In development the page comes from Vite, not the bridge. `web/vite.config.ts` adds an `x-acc-token` header to every proxied `/api` request, reading `<dataDir>/token` each time. The same config loads the bridge's `loadConfig()` for the port and data directory, and a `build` plugin writes a build stamp (`writeBuildStamp`) that the lifecycle features use to tell whether the built page is stale.

`web/index.html` carries the favicon `/erza/mark.webp` and the module entry `/src/main.tsx`. See [Architecture overview](architecture.md) for the bridge side and [Security](../security.md) for the token model.
