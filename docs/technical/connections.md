# Service connections

Direct connections to services (Gmail, Slack, GitHub...) for workflow steps. MCP stays for agents and the long tail; this is for fixed automations. Design decision: `implementation-plan.md`, section D8.

Code: `server/src/features/connections/` (server), `web/src/features/connections/` (the Services tab of the MCP screen), `contracts/connections.ts`.

## Pieces

| File | Job |
|---|---|
| `definition.ts` | The zod format of a service, and the checks that cross fields. |
| `services/*.json` | Built-in services. Adding one is adding a file. |
| `catalog.ts` | Loads the built-in folder and the person's imported services (`<data dir>/connections/services`). |
| `store.ts` | Connection records in `connections.json`; every secret in the vault (`connection-secret-keys.json`). |
| `oauth.ts` | Authorize URL with PKCE, callback, token exchange, renewal, revoke. |
| `calls.ts` | Every call to a service: connection, scope and input checks, token applied last, answer scrubbed of it. |
| `mapping.ts` | Path, query and body templates, answer extraction, input check. |
| `webhook.ts` | `POST /hooks/services/:connection`: signature, replay window, event match, delivery id. |
| `poller.ts` | Polling triggers with a cursor, seen ids and a first check that only notes what exists. |
| `postman.ts` | Postman Collection v2.1 to a small OpenAPI document, then the same importer. |
| `spec-text.ts` | Reads a description as JSON or YAML with safe settings. |
| `xml.ts` | A small, safe XML reader: answers with an XML content type become objects (RSS, Atom, S3 listings). |
| `sigv4.ts` | AWS Signature Version 4 with `node:crypto`, checked against AWS's published examples. |
| `database.ts`, `mysql.ts` | The Postgres and MySQL executors: parameterized queries and the new-rows watch. |
| `openapi.ts` | OpenAPI 3 (JSON) to a service definition. |
| `routes.ts`, `access.ts` | Routes under `/api/connections` and the two public callbacks. |

In the workflow engine: the step `service.action` (`engine/service-step.ts`), the trigger `trigger.service` (`triggers/service-trigger.ts`), the palette presets (`connections/presets.ts`).

## Built-in services

| Service | Actions (risky ones wait for approval) | Trigger |
|---|---|---|
| Gmail | send email (send), reply (send), search, read, add or remove labels, list labels | new email |
| Google Drive | list, search, upload text file, create folder, share (share) | file added or changed (changes feed) |
| Google Calendar | list events, create event, change event (send), delete event (delete) | event added or updated (sync token) |
| Google Sheets | read range, append row, update range | new row (sheet set in the connection settings) |
| Outlook mail | send (send), list, search | new email |
| Outlook calendar | list events, create event | none |
| Microsoft Teams (work or school accounts only) | list teams, list channels, send channel message (send) | none |
| OneDrive | list, list a folder, search, upload text file (replaces a file of the same name, so it asks first), share (share) | file added or changed (delta feed) |
| Slack, GitHub, Jira, Shopify, Airtable, OpenAI-compatible | see their files | see their files |

Google services need the owner's own Google Cloud project (consent screen, the API enabled, a Web OAuth client with the redirect address ERZA shows). Microsoft services need the owner's own Entra ID app registration with delegated Graph permissions; ERZA signs in through the `common` endpoint, so the registration must allow any organizational directory and personal accounts. The setup guide on each service page lists the exact steps. Each action asks only for its own scopes; Microsoft actions also ask for `offline_access` and `User.Read` (token renewal and the Test button).

## Service format

```json
{
  "id": "slack", "name": "Slack", "category": "chat", "icon": "message-square", "docs": "https://...",
  "baseUrl": "https://api.example.com/{region}",
  "settings": { "region": { "label": "Region", "pattern": "^[a-z]+$", "example": "eu" } },
  "auth": { "kind": "oauth2", "authorizeUrl": "...", "tokenUrl": "...", "revokeUrl": "...", "pkce": true, "scopeSeparator": " ", "authorizeParams": {}, "tokenAuth": "body" },
  "setup": { "console": "https://...", "steps": ["Add exactly: {redirectUri}"] },
  "signingSecret": { "label": "Signing secret", "help": "..." },
  "check": { "path": "/me" },
  "failure": { "path": "ok", "equals": false, "messagePath": "error" },
  "actions": [], "triggers": []
}
```

- **auth.kind**: `oauth2`, `api_key` (`in`: `header`, `query` or `path`, `name`, optional `prefix` such as `Bearer `; `path` puts `<prefix><key>` right after the base address, as Telegram's `/bot<token>/` and Discord webhooks need), `bearer`, `basic` (username and password; optional `labels` rename the two boxes; optional `query: { user, pass }` sends them as query parameters instead of the Authorization header, as Trello's key and token), `aws_sigv4` (access key id and secret, `service` such as `s3`; every request is signed with the connection's `region` setting; optional `labels`), `none`.
- **baseUrl** may hold `{placeholders}` and may be nothing but one (`{endpoint}`, for a store whose whole address the person gives); each needs an entry in `settings`, which the person fills when connecting (a Shopify shop address, a Jira site name). A setting with `"optional": true` may stay empty; it cannot be used in the base URL. Settings also fill any `{name}` in a path, query, header or body that the action input does not (an input wins), so a polling trigger can read a spreadsheet, database id or view from the connection.
- **setup.steps** is the guide shown on the service page; `{redirectUri}` is replaced with the address ERZA computes (`http://<host>:<port>/oauth/connections/callback`). The owner registers the app with the provider and saves its client id and secret in ERZA; ERZA ships no client.
- **failure** is for services that answer 200 with an error body (Slack's `ok: false`). Without `equals`, the answer fails when `path` is present at all (GraphQL's `errors`).
- **check** is a harmless GET used by the Test button.

### Action

```json
{
  "id": "send-email", "title": "Send an email", "summary": "...",
  "method": "POST", "path": "/v1/{id}/send", "query": { "q": "{query}" }, "headers": {}, "body": { "to": "{to}" },
  "input": { "type": "object", "properties": { "to": { "type": "string", "title": "To" } }, "required": ["to"] },
  "scopes": ["..."], "risky": "send",
  "output": { "extract": { "id": "id", "subject": "payload.headers[name=Subject].value" } }
}
```

- **bodyFormat**: `form` sends `application/x-www-form-urlencoded` (Twilio, Stripe; nested objects and lists become `a[b]=` and `a[0]=`), `text` sends the body template as plain text (S3); the default is JSON. `$raw` and `$related` bodies take precedence.
- **graphql**: `{ "query": "...", "variables": { "id": "{issue_id}" } }` instead of `body`; the request body becomes `{ query, variables }`, with the variables templated like any body.
- **Templates**: a string that is exactly `{name}` becomes the input value with its type; `{name}` inside text is interpolated (URL-encoded in the path); a missing optional value drops its key. `{ "$mime": { to, cc, subject, body, inReplyTo } }` builds a base64url mail message. A body of `{ "$raw": "{content}" }` sends the text as it is; `{ "$related": [{ "type": "...", "body": ... }] }` sends a multipart/related upload (Drive). Path names may also read connection settings. `{+name}` in a path keeps the slashes of the value (an object key `dir/a.txt`).
- **Extract**: a dotted path (`a.b`, `a[0]`, `a[name=Subject].value`; `\.` is a dot inside a key, as in `@odata\.deltaLink`) or an object of such paths. Without it the whole answer body is the output.
- **scopes**: asked for only when the person ticks this action while connecting; an action whose scopes the connection lacks is refused.
- **risky**: `send`, `delete` or `share` makes the step wait for approval in the Inbox, like an MCP tool that is not allowed. The Inbox also offers **Approve and remember for N hours**: it grants that one action on that one connection to that one workflow (the same grant list as agent tools, shown and revocable at `/api/workflows/:wid/approval-grants`); another workflow still asks, and the policy gate still runs first.

### Trigger

- **webhook**: `event` (`from` header or body, `name`, `equals`), `verify`, `deliveryId` (the run idempotency key: a header or body field, or `{ "from": "raw" }` for a hash of the signed body when the service sends no id of its own), optional `challenge` (Slack's URL verification) and optional `handshake` (`{ "kind": "hub-challenge" }`: answers Meta's `GET ?hub.mode=subscribe&hub.verify_token&hub.challenge` when the token equals the connection's verify token, kept in the vault like the signing secret; the service names it in `verifyToken`). The signing secret is saved on the connection. A `HEAD` request to the hook address answers 200 (Trello checks the address that way).
- **verify** schemes: `timestamped-v1` (header `t=<unix seconds>,v1=<hex>`, as Stripe and Calendly send; `signed` may use `{t}` and `{body}`; any `v1` may match; the window is checked against `t`), `hmac-sha256` and `hmac-sha1` over a `signed` template, with `header`, optional `prefix`, `timestampHeader` for the replay window, `encoding` hex or base64; and `token` (the header must equal the signing secret, GitLab). The template may use `{body}`, `{header.<name>}`, `{url}` (the address the provider called, taking `X-Forwarded-Proto` and `X-Forwarded-Host` from a tunnel) and `{form}` (the form fields sorted by name, name then value, for Twilio). A `application/x-www-form-urlencoded` body arrives as an object in `inputs.body`.
- **polling**: `request` (optional `method` GET or POST, path, query, headers, body), optional `watch` (database services), `itemsPath`, `idPath` (dedupe key), optional `cursor`, optional `tail`, optional `intervalMs`, clamped to `ACC_CONNECTION_POLL_MIN_MS`..`ACC_CONNECTION_POLL_MAX_MS`. Only a trigger a published, switched-on workflow listens to is polled. The first check records what is there and starts nothing.
  - **cursor** `param` is sent next time; `path` is read from the newest item (`from: "item"`, the default), from the last item of an oldest-first list (`from: "last"`, Telegram's `update_id`), or from the answer itself (`from: "body"`, for a token such as a sync token or a delta link). `match` is a regular expression whose first group is the token inside a longer value (a Graph link). `start` (`path`, `query`, `valuePath`) fetches the token the first time, so a changes feed starts from now and the first check starts nothing. `page` (`param`, `path`, `match`) follows paged answers, up to `ACC_CONNECTION_POLL_PAGES`. `seedStatus` names a status (Asana's 412) whose answer holds the first token: it is stored and the check starts nothing. A 410 answer on a trigger with `start` takes a new starting point (changes in between are not delivered).
  - **idPath** may join several paths with `+` (`fileId+time`), so a changed file counts again; `a|b` takes the first alternative present (an RSS guid, else its link).
  - Items are delivered oldest first when the list is (`from: "last"` or `tail`), otherwise the newest-first list is reversed. A sync feed read from the answer (`from: "body"`) that lists oldest first needs `tail` (Asana: 100, the size of one sync).
  - **tail** `n` says the list is oldest first and only its last `n` items are looked at (the Sheets rows; the first column is the row key, so it must be unique).

A run started by a trigger gets the delivery or the item as `inputs.body`, and the idempotency key `service:<workflow>:<connection>:<trigger>:<delivery or item id>`, so a repeat starts nothing.

## How a call is made

1. The step names a connection id, a service and an action. The validator refuses it when the connection is missing, needs connecting again, lacks a scope, or the action does not exist; the Problems list offers **Open Connections to connect**.
2. At run time the policy gate runs (network tier, egress hosts), then, for a risky action, the run parks for approval before any request is sent.
3. `ServiceCalls` reads the token from the vault, renews an OAuth token close to expiry, adds it to the request, retries once on a 401 after renewing, and replaces every copy of the credentials in what it returns or throws.
4. Tokens never reach definitions, events, outputs, logs or exports. A workflow with a service step is not exportable (like `tool.mcp`): the runner has no vault, so there is no export env schema for it. The hosts a service reaches are listed on its page.

## Add a service

1. Create `server/src/features/connections/services/<id>.json` (copy a neighbour of the same auth kind).
2. Run `node scripts/vitest.mjs run tests/unit/connections-format.test.ts`: every file is validated and checked for consistency.
3. Nothing else: the Services tab, the palette entries and the validator read the catalog.

A person can also import one: Services tab, **Import a service from an OpenAPI description**, preview, save. It is kept in `<data dir>/connections/services`. Only the JSON form of OpenAPI 3 is read. Operations that change something are marked risky until the person edits the saved file.

## Services shipped

| Service | Auth | Actions | Triggers |
|---|---|---|---|
| Slack | OAuth | post message*, reply in thread*, list channels, look up user, look up user by email | message posted (webhook) |
| Discord | bot token | send channel message*, list channels | none: interactions need Ed25519 signature checks, not built |
| Discord webhook | webhook token in the address | post to the channel* | none |
| Telegram | bot token (in the path) | send message* | new message to the bot (polling, `offset`) |
| WhatsApp Business | bearer | send text*, send template* | message received (webhook, `X-Hub-Signature-256`, verify-token handshake, token kept in the vault) |
| Twilio | basic (SID and auth token) | send SMS*, list messages | SMS received (webhook, `X-Twilio-Signature`) |
| GitHub | OAuth | create issue*, comment*, review pull request*, add labels, list issues, list pull requests | issue, pull request, push, release (webhook) |
| GitLab | personal token | create issue*, comment on issue*, comment on merge request*, list merge requests | issue, merge request, push (webhook, secret token) |
| Jira Cloud | basic (email and token) | create issue*, search (JQL), comment*, list and run transitions | issue created, updated (webhook, `X-Hub-Signature`) |
| Linear | API key (GraphQL) | list teams, create issue*, move to a state, search | issue, comment (webhook, `Linear-Signature`) |
| Notion | integration token | create page, add blocks, query database (all marked as sharing where they write) | page added or edited (polling a database) |
| Trello | API key and token (query) | create card*, move card, comment* | card created, changed (webhook, `X-Trello-Webhook`) |
| Asana | personal token | create task*, complete task, comment* | project events (polling with a sync token) |
| Airtable | personal token | list, find, add, update records | new record in a view (polling) |
| ClickUp | personal token | create task*, change status, comment* | task created, status changed (webhook, `X-Signature`) |

\* asks for approval in the Inbox every time. Not offered: Slack file upload (`files.upload` is retired and its replacement is three chained calls), Linear webhook replay window (the timestamp is in milliseconds in the body), Airtable "record modified" (dedupe is by record id).

### Setup guides

Each service page shows its own steps. In short: bot-token services (Discord, Telegram) need the token from the provider's bot console; Twilio takes the Account SID and Auth Token; WhatsApp takes the phone number id, a system user token, the verify token you choose and the App Secret; GitLab, Jira, Linear, ClickUp, Trello and WhatsApp webhooks are registered at the provider with the address shown on the connection and the signing secret you give ERZA (ClickUp and Trello create theirs through their API). Notion integrations only see the pages you add them to. Polling triggers (Notion, Asana, Airtable) need their database, project or view filled on the connection.

## Settings

`ACC_CONNECTION_*`, see `docs/configuration.md`: sign-in link life, token renewal margin, call timeout, answer size, polling interval and bounds, remembered ids, import size.

## Format additions for business and data services

All of these are backward compatible: an existing service file reads as before.

- The replay window of `timestamped-v1` is `ACC_WORKFLOW_WEBHOOK_WINDOW_MS` (five minutes by default).
- A polling answer that is a single object counts as a list of one.
- Answers whose content type contains `xml` are read into objects (prefixes dropped, a repeated element becomes a list, only the five built-in entities are expanded, DOCTYPE is ignored).
- Action `local: "presign-get"` (S3 only): builds a presigned GET link; nothing is sent. Lifetime from `expires_seconds`, default `ACC_CONNECTION_PRESIGN_SECONDS`, never over seven days.

### Databases

A service with `"transport": "postgres"` is run by `database.ts` instead of HTTP. Its actions carry `db: "read"` or `db: "write"` (the method and path are placeholders). Connection settings are `host`, `port`, `database`, `ssl` (`require` or `disable`) and `allow_writes` (`yes` or `no`); the user and password are in the vault (so the host is visible to the egress policy; the owner asked for a connection string, this keeps the secret in the vault and the host checkable).

- `query` runs in a `READ ONLY` transaction, so the server refuses any change whatever the SQL says. `execute` is risky (`delete`, so it waits for approval every time) and is refused until the connection says `allow_writes` yes; it runs in one transaction.
- Values travel as bound parameters (`$1`, `$2`) over the extended protocol; a second statement in the text is refused by the server. Parameters must be text, numbers, true/false or null.
- Rows are capped by `ACC_CONNECTION_DB_MAX_ROWS` (the result says `truncated`), the statement by `ACC_CONNECTION_TIMEOUT_MS`.
- Trigger `new-row` watches `watch_table` by `watch_column` (a column that grows, `id` or `created_at`); both are checked as plain identifiers and quoted. Each row carries `row_id`, the cursor value.
- MySQL (`transport: mysql`, `mysql.ts`, library `mysql2`) follows the same pattern: the statement is prepared on the server with bound `?` parameters (one statement only), a read runs in `START TRANSACTION READ ONLY`, the row cap is the session's `sql_select_limit`, the time limit is `max_execution_time` plus a client timer, writes need `allow_writes` and approval, and `ssl` set to require verifies the server certificate.

### S3-compatible storage

`s3.json` uses `aws_sigv4` with path-style addresses (`endpoint/bucket/key`), so one definition covers AWS S3, MinIO and R2: the endpoint, region and bucket are settings. Actions: list, read text, write text (risky), presign (risky, `share`). The trigger `new-object` matches on key plus `LastModified` and looks at the first 1000 keys.

## Services shipped

HubSpot, Stripe, Shopify, Zendesk, Intercom, SendGrid, Calendly, Typeform, RSS or Atom, PostgreSQL, MySQL, S3-compatible storage (see their files for scopes and setup text). Anything that sends, spends, deletes or shares is risky: Stripe refund, SendGrid send, Zendesk public comment, Intercom conversation and reply, S3 write and presign, database writes.

## Importing

OpenAPI import also reads: servers that are only a path (the address is asked for when connecting), `$ref` parameters, `allOf`, `oneOf`/`anyOf` and `["string","null"]` types, form-encoded bodies (as `encoding: form`), and drops a body on GET or DELETE with a note. Names such as `__proto__` and operations whose path parameters cannot be used are skipped with a note. A Postman Collection v2.1 JSON pasted into the same box is converted first (`postman.ts`). Real fixtures: `tests/fixtures/openapi`.

## Verified against provider docs

Stripe (`Stripe-Signature` `t=,v1=`, signed `t.body`, five-minute default tolerance), Calendly (`Calendly-Webhook-Signature` `t=,v1=` hex over `t.body`; Calendly's examples use a three-minute tolerance, and ERZA's window is `ACC_WORKFLOW_WEBHOOK_WINDOW_MS`), Typeform (`Typeform-Signature` `sha256=` plus base64 HMAC of the raw body), Zendesk ticket sorting and comment bodies, Intercom `POST /conversations/{id}/reply` with `message_type`, `type: admin`, `admin_id`, `body`, and AWS SigV4 (published examples run as tests). Not confirmed from provider docs: the Calendly event payload field `payload.uri` used as the delivery id, and HubSpot's `HAS_PROPERTY` search filter on `lastmodifieddate`.
