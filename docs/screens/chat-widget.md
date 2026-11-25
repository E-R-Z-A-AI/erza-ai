# Chat widget

The chat a client's visitors use. It is served by the runner in a cross-origin frame and opened from a launcher button on the client's page. It is not a screen of ERZA.

## What it holds

- A launcher button, an AI disclosure line, a transcript, a typing line, an error line with a retry button, a message box and a send button.
- Replies are plain text with paragraphs, lists, bold and inline code. A link is live only for a host the client allowed.
- Under a reply: its sources (title, section, page) and two rating buttons.

## Checks before each widget release

Automated: `tests/e2e/chat-widget.spec.ts` (keyboard walk, one announcement per reply, alert on error, 320 pixel reflow, text spacing, Arabic direction, text-only rendering) and `tests/integration/chat-widget.test.ts` (origins, frame policy, file size, contrast).

By hand, one pass in English and one in Arabic, with a screen reader:

1. Tab to the launcher. It is announced as a button with its name and "collapsed".
2. Open it. Focus lands in the message box and the dialog name is read. The AI disclosure line is read before anything else.
3. Send a question. "The assistant is typing" is announced as a status, then the finished reply is read once, not word by word.
4. Move to the sources and the rating buttons. Each has a name; a pressed rating says so.
5. Force an error (stop the model). The error is announced at once and the retry button is reachable.
6. Press Escape. The dialog closes and focus is on the launcher.
7. Arabic: the reading order of a message that holds an English product name and a number is right, and the launcher sits on the correct side.
