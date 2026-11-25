# Facebook Pages and Instagram connector study

Facts below come from the provider's public documentation as known when the connector was written. They were not re-checked against a live app in this pass. The Graph version in the connector (v21.0) expires about two years after release; renew it before then.

## Sources

- https://developers.facebook.com/docs/graph-api/ — Graph API reference, version v21.0, licence: proprietary documentation, read only
- https://developers.facebook.com/docs/pages-api/ — Pages API, licence: proprietary documentation, read only
- https://developers.facebook.com/docs/instagram-platform/content-publishing/ — Instagram content publishing, licence: proprietary documentation, read only
- https://developers.facebook.com/docs/graph-api/overview/rate-limiting/ — rate limiting, licence: proprietary documentation, read only

## Auth

- OAuth 2.0 with the person's own Meta app; scopes are comma-separated.
- The user token is exchanged for a long-lived one (about 60 days). A Page token is read per call from `GET /{page-id}?fields=access_token` with the user token.
- `pages_manage_posts`, `pages_manage_engagement` and the Instagram publishing scopes need app review for people other than the app's admins and testers; development mode is enough for the owner's own Pages.
- What breaks: the person removes the app, changes their password, or the long-lived token ends; calls then answer error code 190 and the connection is connected again.

## Pagination

- Cursor paging with `paging.cursors.after`; wave 1 reads one page capped at 100 items and the item cap.

## Rate limits

- Application and Page level limits answer HTTP 4xx with `error.code` 4, 17 or 32, often without a 429; headers `X-App-Usage` and `X-Page-Usage` report use.
- Instagram allows about 100 API-published posts per account in 24 hours; the service declares an `ig-publish` bucket of 100 per day.
- The connector reports codes 4, 17 and 32 as "limiting calls" and does not retry them itself.

## Edge cases

- The Page token must never reach a workflow field: it is concealed in the call the moment it is read, so output, errors and logs show `[hidden]`.
- Instagram publishing is two steps: a media container that Instagram processes, then `media_publish`. The connector waits for `FINISHED`, fails on `ERROR` or `EXPIRED`, and an expired deadline publishes nothing.
- The image for Instagram must be at a public HTTPS address that Meta can fetch.
- Webhook deliveries are signed with the app secret in `X-Hub-Signature-256`; the subscription handshake echoes `hub.challenge` when the verify token matches.

## Where ERZA differs

- The derived Page token lives only in memory for one call and only travels to graph.facebook.com.
- Posting, replying and publishing ask first; Page and Instagram posts read back are marked untrusted.
- Each action asks for the one or two scopes it needs.

## Code copied

none
