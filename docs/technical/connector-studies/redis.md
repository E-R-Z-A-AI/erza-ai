# Redis connector study

Facts below come from the project's public documentation as known when the connector was written; RESP2 and the commands used are long stable. The connector speaks RESP itself over the SDK socket, so no client library is involved.

## Sources

- https://redis.io/docs/latest/develop/reference/protocol-spec/ — RESP protocol specification (RESP2), licence: CC-BY-SA-4.0 for the documentation; nothing copied
- https://redis.io/docs/latest/commands/ — command reference (Redis 7), licence: CC-BY-SA-4.0; nothing copied
- https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/ — ACL guide, licence: CC-BY-SA-4.0; nothing copied

## Auth

- `AUTH username password` from Redis 6 with ACL users; before 6, `AUTH password` authenticates the default user, which is the fallback when the user name is `default`.
- No token lifetime: the password is valid until changed. A wrong password answers `WRONGPASS` and the call fails without retry.
- The setup steps suggest an ACL user limited to the commands and keys ERZA needs.

## Pagination

- `SCAN` returns a cursor and a page of keys; `0` means done. `KEYS` is never sent, since it blocks the server.
- `LRANGE` and `XRANGE` are capped at `ACC_CONNECTION_SDK_STREAM_ITEMS` items per call.

## Rate limits

- Redis itself has no rate limit; the server's `maxclients` caps connections.
- The service file allows 600 calls a minute and two at a time per connection, and every call opens and closes its own connection.

## Edge cases

- Values are bytes: text comes back as text, anything that is not valid UTF-8 comes back as base64 with `encoding: base64`, and `set-value` accepts base64 in.
- A key or value holding CR or LF cannot break the frame, because every argument is length-prefixed.
- `SELECT` fails on a cluster, so a database number other than 0 only works on a single server.
- A reply larger than `ACC_CONNECTION_SDK_SOCKET_BYTES` ends the call instead of filling memory.
- `XRANGE` with an exclusive start (`(id`) needs Redis 6.2 or newer.

## Where ERZA differs

- The command word comes from a fixed allowlist in code; no input can name a command, so `EVAL`, `CONFIG`, `FLUSHALL` and their kind are unreachable.
- Plain text is allowed only to a private address; any public host must use TLS, verified against the host name.
- Deleting keys and publishing ask first.

## Code copied

none
