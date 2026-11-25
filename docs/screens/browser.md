# Agent browser

A separate browser that an agent drives for you: it opens pages, reads them, clicks and types. You watch it live, take it over when you want, and approve anything that pays, sends or acts where you are signed in. It is off until you turn it on.

It is not your own browser. It starts empty, with its own profile, and never sees your bookmarks, saved passwords, cookies or extensions.

## Turn it on

1. In **Settings**, under **Approvals and security**, turn on the agent browser (or put it in `.env`). It is a risky setting, so it asks you to confirm and is written to Activity. Restart ERZA when the banner asks.
2. Choose which browser it runs with:
   - `chromium` (the default): Chrome for Testing. Download it once: in the ERZA folder run `npx playwright-core install chromium`.
   - `msedge`: the Edge that is already on Windows. Nothing to download.
   - `chrome`: an installed Google Chrome.

When it is on, every chat has a **Browser** button in its header. When it is off, the button is not there, agents get no browser tools, and a workflow step that reads a page fails.

If no browser can start, the panel says so under **No browser can start right now.** and tells you what to do.

## When it is used

- **By an agent in a chat.** The agent gets the `browser_*` tools from ERZA's own tool server: open, go to a page, read the page, take a screenshot, scroll, wait, manage tabs, click, type, press a key, choose from a list, ask you to step in, and close. Each chat has at most one browser, and only that chat can use it.
- **By you.** Press **Browser**, then **Open a browser**. It starts in your hands, for looking something up or signing in before you hand it to an agent.
- **By a workflow.** The **Read a web page** step opens one page, waits for it, reads its text, links or structure, and closes. It never clicks or types. It needs **Runs in project** set in the workflow settings, and its host must be in the step's approved manifest.

## The panel

Press **Browser** in a chat header. A green dot means this chat has a browser open; an amber dot means a browser is waiting for your answer.

- **Browsers in this project**: who started each one (this chat, another chat, a workflow run, or you), who has it now, and when it closes by itself. **Close** ends it.
- **The bar under the list** says who drives: the agent, you, or nobody (paused).
- **Take over**: the browser is yours. The agent's browser tools wait until you give it back. You can type, click, scroll, change tabs and use the address bar. Press **Type into the page** to send your keys to the page; **Shift+Esc** gives them back to ERZA. Arabic and other input methods work.
- **Give back to the agent**: for each site you signed in to, or left open in a tab, choose **Ask each time** (the default) or **Allow for this browser session**.
- **Pause the agent** and **Resume**: stop the agent without taking the browser.
- **The agent is waiting for your answer**: a card names the site and what the agent wants, with **Answer in the conversation**.
- **What happened in this browser**: every action, by the agent, by you or by ERZA, with the site name and the outcome.

Only you, at the computer that runs ERZA, can take over, type, start or close a browser. From a phone you see the list, with addresses cut to the site and path, but not the live picture.

## What you approve

The browser tools count as **Uses the network**, so they follow your [approval policy](sessions.md#set-your-approval-policy) for that tier, and the card lets you allow browsing for the rest of the chat. Whatever you choose there, these actions ask every time, in the chat that asked, as **Needs your decision: ERZA browser**:

| The agent wants to | Why it asks |
|---|---|
| Click Pay, Buy, Checkout, Subscribe or the Arabic words for them, fill a card field, or act inside a payment provider's frame | It may cost money. |
| Click, type or send anything on a site where you are signed in | It acts as you. Following a plain link and reading never ask. |
| Open a sign-in address that hands your sign-in on to another site | Your account would sign that site in. |
| Type personal data, or send a form it filled with personal data | It leaves your computer. |
| Post or send text it wrote | It speaks for you. A search does not ask. |
| Act on an element ERZA could not read | ERZA cannot tell what it does. |

ERZA also stops two things a page does by itself and asks you: a page that sends a form while the agent drives without having clicked anything, and a page of another site that writes into a site where you are signed in.

The card shows what will happen, and for typing, the exact text. On a signed-in site you can allow acting there for the rest of the chat. An unanswered question is denied after 10 minutes. In a run nobody watches, every one of these is refused.

## What it never does

- Type into a password or one-time code field. The agent asks you to take over, and you sign in yourself.
- Upload a file, download a file (downloads are cancelled and the agent is told), or keep a pop-up dialog open (ERZA dismisses it).
- Open an address that is not `http` or `https`, or that carries a user name or password.
- Use the camera, the microphone, your location, notifications or the clipboard.
- Run an extension. A browser that would run one, or that sends its traffic around ERZA, is closed or never starts.

## What it can never reach

Every connection the browser makes goes through a small gate ERZA starts for that browser alone. The gate looks up the address itself and connects only to the address it checked.

- **ERZA itself**: its address, its port and its other ports, on any address of this computer.
- **This computer**: only on a port you list. Add `localhost:5173` for a dev server; a bare `localhost` opens nothing.
- **Your network** (192.168.x, 10.x and the like): only an address you list.
- **Cloud metadata and link-local addresses** (169.254.169.254 and the like): never, whatever you list.
- **Hosts your project's policy denies**, and anything at all when the policy denies the network.

You list addresses in [Project settings](project-settings.md), under **Workflow steps on your network**. The same list serves the project's workflow steps. When the browser is stopped, the panel says which site and why; when listing it would help, it links to that setting.

## Where its data is kept, and how to clear it

| What | Where | How long |
|---|---|---|
| The browser's profile: cookies, sign-ins, cache | `browser/live/<id>` in ERZA's data folder | Deleted when the browser closes, and any leftovers when ERZA starts. A folder your antivirus holds is tried again every 30 seconds. |
| The record of actions | ERZA's database | 30 days after the browser closed. It keeps the kind of action, the site name and the outcome, never what was typed, a full address or page text. |
| Opened, refused, approved and closed | [Activity](activity.md) | As long as Activity keeps its log. |

Agents cannot read or write the browser's folder, and backups leave it out.

To clear a browser, press **Close**: its folder, with every sign-in in it, is deleted at once. Nothing from it is kept for a later browser; each one starts empty. There is no button to delete the record of actions sooner.

## Limits

| Limit | Default | Setting |
|---|---|---|
| Browsers open in one project | 3 | `ACC_BROWSER_MAX_SESSIONS` |
| Browsers open on this computer | 6 | `ACC_BROWSER_MAX_TOTAL_SESSIONS` |
| Tabs in one browser | 8 | `ACC_BROWSER_MAX_TABS` |
| Closes when nobody used or watched it for | 15 minutes | `ACC_BROWSER_IDLE_MS` |
| Closes after | 4 hours | `ACC_BROWSER_MAX_LIFETIME_MS` |

A browser also closes when its chat is cancelled, fails or hits a limit, when its workflow run ends, and when ERZA stops. The panel says why. Each browser is its own process of about 400 MB.

All the browser's settings are on [Configuration](../configuration.md), under Browser.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_BROWSER`, `ACC_BROWSER_CHANNEL`, `ACC_BROWSER_ENABLED`, `ACC_BROWSER_IDLE_MS`, `ACC_BROWSER_LOG_RETENTION_DAYS`, `ACC_BROWSER_MAX_LIFETIME_MS`, `ACC_BROWSER_MAX_SESSIONS`, `ACC_BROWSER_MAX_TABS`, `ACC_BROWSER_MAX_TOTAL_SESSIONS`.
