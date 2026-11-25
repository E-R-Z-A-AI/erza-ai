# WordPress connector study

Facts below come from the project's public documentation as known when the connector was written. They were not re-checked against a live site in this pass.

## Sources

- https://developer.wordpress.org/rest-api/reference/posts/ — WordPress REST API posts reference (WordPress 6.x), licence: GPL-2.0-or-later; nothing copied
- https://make.wordpress.org/core/2020/11/05/application-passwords-integration-guide/ — Application Passwords guide, licence: GPL-2.0-or-later; nothing copied

## Auth

- Basic auth with a user name and an Application Password (WordPress 5.6 and later).
- WordPress refuses Application Passwords over plain HTTP, and the base URL is HTTPS only.
- The password carries every right of its user and never expires; there are no scopes, so the setup steps ask for a dedicated Author or Editor user.

## Pagination

- `page` and `per_page` (at most 100); the headers `X-WP-Total` and `X-WP-TotalPages` report the size.
- ERZA stops on a short or empty page and at the page cap, so it does not need the headers.

## Rate limits

- WordPress itself sets none; the host or a security plugin may answer 429 or 503.
- The service file starts at 60 per minute with two calls at a time.

## Edge cases

- `title.rendered` and `content.rendered` are HTML with entities; `?context=edit` returns `raw` but needs edit rights.
- A site without pretty permalinks answers only at `?rest_route=/wp/v2/...`; wave 1 needs pretty permalinks.
- A site in a subfolder keeps the folder in the `site` setting (`example.com/blog`), which the pattern allows; `@`, `:`, `?` and a leading slash are refused.
- `DELETE` without `force=true` moves the post to the trash, so it can be restored on the site.

## Where ERZA differs

- Writing a draft fixes `status` to `draft` in the service file; the action has no status input, so a workflow cannot publish through it.
- Publishing and trashing ask first; published text is marked untrusted when read back.
- The site host must resolve to a public address unless the owner lists it as a private host.

## Code copied

none
