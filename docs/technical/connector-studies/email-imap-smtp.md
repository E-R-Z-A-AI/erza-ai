# Email (IMAP and SMTP) connector study

Facts below come from the protocol standards. No mail library was found that accepts a socket the SDK opens, so SMTP and the small IMAP subset are written over the SDK socket: a library that opens its own socket would bypass the host guard.

## Sources

- https://www.rfc-editor.org/rfc/rfc9051 — IMAP4rev2, licence: IETF Trust legal provisions (BCP 78), read only; nothing copied
- https://www.rfc-editor.org/rfc/rfc5321 — SMTP, licence: IETF Trust legal provisions (BCP 78), read only; nothing copied
- https://www.rfc-editor.org/rfc/rfc3207 — SMTP STARTTLS, licence: IETF Trust legal provisions (BCP 78), read only; nothing copied
- https://www.rfc-editor.org/rfc/rfc4616 — SASL PLAIN, licence: IETF Trust legal provisions (BCP 78), read only; nothing copied
- https://www.rfc-editor.org/rfc/rfc2045 — MIME part one, licence: IETF Trust legal provisions (BCP 78), read only; nothing copied

## Auth

- IMAP `LOGIN` with a quoted user name and app password; SMTP `AUTH PLAIN`. Both only after encryption, unless the server is on a private address and the owner chose `off`.
- App passwords do not expire until revoked. OAuth mailbox login (XOAUTH2) is not in wave 1; Gmail and Outlook have their own connectors.

## Pagination

- `UID SEARCH UID n:*` then `UID FETCH` of the newest `ACC_CONNECTION_SDK_STREAM_ITEMS` UIDs. A server answers the highest UID even when none is newer, so UIDs at or below the start are dropped.

## Rate limits

- Providers cap simultaneous logins and messages per day; the service file allows 30 calls a minute and one at a time per connection, and each call opens and closes its own connection.

## Edge cases

- A CR or LF in a recipient, the subject, the user name or the password is refused before any connection, so no header or command can be injected.
- A STARTTLS the server does not offer fails the call and nothing is sent or logged in plain; bytes received before the handshake are dropped.
- Moving to the trash is `UID COPY` then `\Deleted`, never `EXPUNGE`, so the message can be restored.
- A changed UIDVALIDITY makes old UIDs meaningless: the trigger answers `gone` and the Poller re-seeds without starting runs.
- Folder names outside plain ASCII need modified UTF-7; wave 1 refuses them instead of guessing.
- Attachments are listed by name, type and size and never fetched into the output.

## Where ERZA differs

- Sending asks first, deleting asks first, and every message read is marked untrusted, since mail is written by other people.
- No library opens its own socket: every byte goes through the host guard, the socket cap and the byte cap.
- The connection is not pooled; IDLE push waits for a lifecycle to stop it.

## Code copied

none
