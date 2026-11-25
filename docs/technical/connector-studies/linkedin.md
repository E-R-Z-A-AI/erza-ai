# LinkedIn connector study

Facts below come from the provider's public documentation as known when the connector was written. They were not re-checked against a live app in this pass; the API version string in the service file is dated and must be renewed when LinkedIn retires it.

## Sources

- https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin — Share on LinkedIn (self-serve), licence: CC-BY-4.0 for the text; nothing copied
- https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api — Posts API, version 202411, licence: CC-BY-4.0; nothing copied
- https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2 — Sign In with LinkedIn using OpenID Connect, licence: CC-BY-4.0; nothing copied

## Auth

- OAuth 2.0 authorization code flow with the person's own LinkedIn app; PKCE is not offered for web apps.
- Scopes: `openid` and `profile` to read the member id, `w_member_social` to post and delete as the member. Both products are self-serve.
- Access tokens last about 60 days; refresh tokens are issued only to approved partners, so ERZA's reconnect path is the normal renewal.

## Pagination

- None in wave 1: reading posts needs `r_member_social`, which is restricted.

## Rate limits

- LinkedIn publishes per-app and per-member daily limits only in the developer portal once an app uses an endpoint; excess answers 429.
- The service file starts at 30 per minute and 100 per day.

## Edge cases

- The new post's id comes in the `x-restli-id` response header with an empty body, so the post actions copy that header into the output.
- The `Linkedin-Version` header (YYYYMM) expires about a year after release; an expired version answers 426.
- Posting for an organisation page needs the Community Management API and approval; wave 1 posts only as the member.
- A post id in the delete path is URL-encoded (`urn%3Ali%3Ashare%3A...`); the input pattern accepts only share and ugcPost ids.

## Where ERZA differs

- Only the official API is used, with the narrowest self-serve scopes per action.
- Both writing actions and delete ask first.
- A sign-in past its date without a refresh token gives a reconnect message instead of a failed post.

## Code copied

none
