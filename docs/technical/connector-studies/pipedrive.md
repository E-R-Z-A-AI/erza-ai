# Pipedrive connector study

Facts below come from the provider's public documentation as known when the connector was written. They were not re-checked against a live account in this pass; the first live use confirms them and the fixtures are re-recorded then.

## Sources

- https://developers.pipedrive.com/docs/api/v1 — Pipedrive API v1 reference, version v1 (2026), licence: proprietary documentation, read only
- https://pipedrive.readme.io/docs/core-api-concepts-rate-limiting — rate limiting guide, licence: proprietary documentation, read only

## Auth

- Personal API token per user, sent in the `x-api-token` header (the `api_token` query form also works but puts the token in URLs and logs, so it is not used).
- The token never expires and acts as the user who made it, with that user's visibility. There are no scopes.
- What breaks: the user regenerates the token or loses access; calls then answer 401 and the connection is connected again.

## Pagination

- v1 list endpoints take `start` and `limit` (at most 500) and answer `additional_data.pagination.next_start` while `more_items_in_collection` is true.
- ERZA treats `next_start` as a cursor (`paginate.mode: cursor`), so it never computes offsets itself.
- v2 endpoints page by an opaque `cursor`; wave 1 stays on v1, where every action of the table exists.

## Rate limits

- A token-based budget per company and plan, measured over a rolling window; excess answers 429.
- Headers `x-ratelimit-limit`, `x-ratelimit-remaining` and `x-ratelimit-reset` report it.
- The service file starts at 120 calls per minute, to be calibrated on first live use; ERZA retries a 429 by the retry rule.

## Edge cases

- A 200 answer with `success: false` is a failure; the service file's `failure` rule turns it into one.
- Custom fields come as 40-character hash keys; the output keeps them untouched, so a later step can map them.
- A deleted deal stays readable with `status: deleted` for 30 days, so `delete-deal` is a soft delete and asks first.
- A company domain with a dot, slash or at sign is refused by the setting pattern before any call.

## Where ERZA differs

- The token is sent in a header, never in the query string, so it cannot leak through a logged URL.
- Paging is capped by `ACC_CONNECTION_ACTION_PAGES` and `ACC_CONNECTION_ACTION_ITEMS`, and deal lists are marked untrusted because titles and notes are written by other people.
- Deleting asks first; updating is a PUT and may be retried after a passing failure, creating is not.

## Code copied

none
