# Supabase connector study

Facts below come from the project's public documentation as known when the connector was written. They were not re-checked against a live project in this pass.

## Sources

- https://supabase.com/docs/guides/api — Supabase REST API guide (2026), licence: Apache-2.0 for the docs repository; nothing copied
- https://postgrest.org/en/stable/references/api/tables_views.html — PostgREST tables and views reference, version 12, licence: MIT; nothing copied

## Auth

- The project API key goes in the `apikey` header; the gateway also reads a `Authorization: Bearer` with the same key, so the service file sends both (`alsoBearer`).
- The anon key respects Row Level Security; the service_role key bypasses it. ERZA does not parse the key to tell them apart; the setup steps say to use the anon key.
- Keys do not expire until rotated in the dashboard.

## Pagination

- `limit` and `offset` query parameters; `Range` headers also work.
- The project's `db-max-rows` (1000 by default) cuts a page silently, so the paginator stops on a short page rather than on a count.

## Rate limits

- The gateway limit depends on the plan; excess answers 429.
- The service file starts at 600 per minute.

## Edge cases

- PostgREST updates or deletes every row when no filter is given, so `update-rows` and `delete-rows` require column, operator and value before any request.
- A filter is `column=op.value`; the column has a pattern and the operator is an enum, so an input cannot add another filter or a logical `or`.
- Row Level Security hides rows without an error: an empty answer can mean a policy.
- `Prefer: count=exact` is slow on large tables, so it is not used.

## Where ERZA differs

- The filter is mandatory on writes that change rows, and deleting asks first.
- The key goes only in headers, never in a URL.
- Calling database functions (`/rpc`) is left out until each function can carry its own risk.

## Code copied

none
