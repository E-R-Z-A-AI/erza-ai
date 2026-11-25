# Google Docs connector study

Facts below come from the provider's public documentation as known when the connector was written. They were not re-checked against a live account in this pass; the first live use confirms them.

## Sources

- https://developers.google.com/docs/api/reference/rest — Google Docs API v1 reference (2026), licence: CC-BY-4.0 for the text, Apache-2.0 for code samples; nothing copied
- https://developers.google.com/docs/api/limits — usage limits page, licence: CC-BY-4.0; nothing copied

## Auth

- OAuth 2.0 with the person's own Google Cloud client, the same one Gmail and Drive use in ERZA.
- Scopes: `documents.readonly` to read, `documents` to create and edit. `drive.file` would also work for documents the app created, but cannot open documents made elsewhere.
- Access tokens last about an hour and are refreshed with the offline refresh token. An app in testing mode loses its refresh token after 7 days.

## Pagination

- None: a document is read whole. `includeTabsContent=true` changes the body shape to tabs; wave 1 does not ask for it.

## Rate limits

- About 60 write requests per minute per user and 300 reads per minute per user, per project; excess answers 429 `RESOURCE_EXHAUSTED`.
- No rate headers are documented; the retry rule backs off exponentially.
- The service file declares a `default` bucket of 60 per minute for writes and a `read` bucket of 300.

## Edge cases

- `insertText` indexes count UTF-16 code units, so appending uses `endOfSegmentLocation` and never an index.
- `batchUpdate` can carry `writeControl.requiredRevisionId` to refuse an edit to a document that changed; the answer carries the new revision, which the output keeps.
- `replaceAllText` with `matchCase: true` reports `occurrencesChanged`; zero is a success, not a failure.

## Where ERZA differs

- Each action asks for exactly one narrow scope, so reading never grants editing.
- The read output is marked untrusted, since a document holds text other people wrote.
- A plain-text flattening of the body waits for the data transform step instead of being a second action.

## Code copied

none
