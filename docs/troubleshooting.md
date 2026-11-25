# Troubleshooting

Start with the doctor. It prints one line per check (PASS, WARN, FAIL or SKIP) with what to do, whether ERZA is running or not:

```powershell
npm run erza -- doctor
```

## The port is already in use

`npm start` stops with "port 4517 is already in use. ERZA may already be running".

ERZA (or another program) is already running on that port. Check with `npm run erza -- status`. If it is ERZA, open `http://127.0.0.1:4517` in your browser, or stop it with `npm run erza -- stop`. To run on another port, set `ACC_PORT` in your `.env`, for example `ACC_PORT=4600`.

## An agent is not signed in or not found

Home shows **not found** next to Claude Code or Codex, or a chat fails at once.

- Not found: install the runtime, or point ERZA at it with `ACC_CLAUDE_PATH` or `ACC_CODEX_PATH`. Without the command on PATH, ERZA uses the copy bundled with its SDK.
- Not signed in: the chat says what to do. For Claude Code, run `claude` once in a terminal to sign in (or set `ANTHROPIC_API_KEY`). For Codex, run `codex login` (or set `CODEX_API_KEY`). Then start the chat again.

ERZA checks sign-in when a chat starts, not before.

## Search by meaning is off

Knowledge says **Search by meaning off**, or the Dashboard says model services are not ready.

No embeddings service is set up. Open **Models** and set up **Search by meaning**, for example with Ollama on your computer: [Know-how](know-how.md#set-up-local-models-with-ollama-and-whispercpp). Word search keeps working without it. If it says **Search by meaning paused**, the service failed; check it is running, press **Test it** on Models, then **Re-read the folder** on Knowledge.

## The first answer from a local model is slow

The first call loads the model into memory, which can take a while for a large model. Later calls are fast until Ollama unloads it. ERZA loads the chat model when it starts, keeps it loaded for `ACC_MODEL_CHAT_KEEP_ALIVE` (30 minutes; `-1` keeps it loaded), and a quick-assistant request waits for a load in progress (`ACC_ASSISTANT_WARM_WAIT_MS`). A call that takes longer than `ACC_MODEL_TIMEOUT_MS` (2 minutes) fails.

## A chat seems stuck

Look for **Needs approval** on the chat, or "N waiting for your decision" on Home. The agent waits for you. Open the chat and choose **Allow** or **Deny**. Unanswered, the request is denied after 10 minutes (`ACC_APPROVAL_TIMEOUT_MS`).

A chat started from the command line or a schedule cannot be approved from there. A CLI chat waits for you in the app. A scheduled run denies every approval at once, so give it a read-only task.

To stop a chat, press cancel. It shows **Stopping** until the runtime confirms, or **Stop unconfirmed** if it never does.

## A PDF is not searchable

Knowledge lists it under **not searchable**, or says "Scanned PDF: set up OCR in Models".

The PDF is a scan: its pages are images, with no text. Set up **Text from scans** on Models with a vision model, and add `application/pdf` to its **Accepted file types**. Then **Re-read the folder**. Digital PDFs over 300 pages are read only up to that page (`ACC_KNOWLEDGE_PDF_MAX_PAGES`).

## Docling was not found

Ask documents lists PDF and Office files as not readable, with "Docling was not found". Install it with `uv tool install docling` (about 1.3 GB), then ask again. If it is installed but not on PATH, set `ACC_DOCUMENTS_DOCLING` to its command. md and txt files are read without it.

## Arabic text in a PDF looks scrambled

Docling can break Arabic letters in some PDFs. ERZA checks them against the PDF's own text with pdftotext and uses that text where it is intact. Without pdftotext, Docling's text stands. ERZA finds pdftotext on PATH or inside Git for Windows; otherwise install Git for Windows or set `ACC_DOCUMENTS_PDFTOTEXT`.

## Ask documents says "not read yet" or "reading now"

"Not read yet" means the first read has not run. "Reading now" means it is running. Docling loads its models once per batch, so a large folder takes a while. Wait, then ask again. A file that stays not readable shows the reason beside it.

## "ccusage is not installed", or no cost is shown

The Dashboard says "ccusage is not installed at ...". It comes with ERZA as an npm dependency: run `npm install` in ERZA's folder, or set `ACC_COST_CLI` to its script.

## Kit numbers shows only the cost

The kit in that project is older than 2.0 and records no events, drift or proposals. Update the kit in the project; see [Kit](screens/kit.md).

## A drift draft "was not offered"

The run's result on Schedules says why, after "Not drafted": the chat model's change named a path that does not exist, it removed lines that no finding names, it rewrote most of the doc, or its answer stopped at its token limit ("the chat model failed"). The drift report stays in the Inbox. Nothing was written. Edit the doc by hand from the findings, or set a stronger chat model on Models and draft again.

## `erza update` refuses because package-lock.json changed

It says "package-lock.json differs from what node_modules was installed from". Run `npm install` in ERZA's folder, then `npm run erza -- update`. Do not run `npm ci` while ERZA runs: it deletes `node_modules` under the running app. ERZA does not install packages for you.

## Arabic search misses things

- Word search compares Arabic words after folding spelling variants, so أحمد and احمد match. It does not translate: an English word does not find an Arabic passage.
- To search across languages, set up **Search by meaning** with a multilingual embedding model. See [Search in Arabic and English](know-how.md#search-in-arabic-and-english).
- Words under three letters match only as whole words.
- After you change the embedding model, wait until the status says **Search by meaning on** without a percentage.

## Phone access does not work

- Home must say "Remote access: on for …". If it says off, set `ACC_REMOTE_HOSTS` to the exact name from `tailscale serve status` and restart ERZA.
- Check `tailscale serve status` shows the ERZA port, and that the phone is signed in to the same tailnet.
- "Unexpected Host header": the name you opened is not in `ACC_REMOTE_HOSTS`.
- Refused with your login: add it to `ACC_REMOTE_USERS`.
- An action says it is refused remotely: that change is allowed only on the computer. See [Security](security.md#phone-access).
- Tailscale Funnel is always refused. Use `tailscale serve`.

## The agent browser does not start

- **No Browser button in a chat**: the agent browser is off. Turn on `ACC_BROWSER_ENABLED` in Settings and restart ERZA. See [Agent browser](screens/browser.md#turn-it-on).
- **"The browser the agent uses is not installed yet"**: in the ERZA folder run `npx playwright-core install chromium`, or set `ACC_BROWSER_CHANNEL=msedge` in `.env` and restart ERZA.
- **"This browser does not send its traffic through ERZA"** or **"An extension is forced into this browser"**: a system or company policy sets a proxy or an extension for that browser, so ERZA will not use it. Try `ACC_BROWSER_CHANNEL=chromium`: a policy set for Edge or Chrome may not cover it.
- **"The browser was stopped from opening localhost"**: add the address with its port, such as `localhost:5173`, in [Project settings](screens/project-settings.md) under **Workflow steps on your network**.

## Other things

- **"The web app is not built yet"**: run `npm run setup` again.
- **ERZA refuses to start with one sentence about a setting or the data folder**: fix that setting in `.env`, or make the data folder writable. An older ERZA refuses data written by a newer one; update ERZA instead.
- **"This browser is not paired" or "Not signed in. Run erza open"**: run `npm run erza -- open`; it opens ERZA with a one-time link that expires after two minutes. Do the same when your pairing has expired (`ACC_BROWSER_SESSION_HOURS`, a week by default). For a phone, pair it from Settings in the page and open the link it shows on the phone.
- **The command line says "ERZA is not running"**: start it with `npm start`. The CLI talks to the running app and exits with code 2 when it is not there.
- **A project shows Missing**: its folder moved or was deleted. Remove the registration and register the new place.
- **Harness operations fail at once**: install Git, and check `ACC_PWSH` and `ACC_GIT` (`npm run erza -- doctor` shows which PowerShell is in use).
- **Going back to a restore point did not undo everything**: a restore point covers the files in the project folder only. What a command changed elsewhere on the computer, in a database, or sent over the network is not in it, nor are ignored and skipped folders. No restore point at all: the screen gives the reason (git missing, a folder over the limits, your home folder or a drive root). See [Restore points](screens/artifacts.md#restore-points).
