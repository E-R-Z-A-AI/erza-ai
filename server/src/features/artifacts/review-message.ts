import type { ReviewComment } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../shared/untrusted.ts';

const OPEN = '⟦';
const CLOSE = '⟧';
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const hide = (text: string) => redactSecrets(text).text;

// One message for the agent: per comment, the file, the quoted passage with the text around it (fenced as file content,
// never as instructions), and the person's words. Values that look like credentials are hidden in every quote.
export function composeReviewMessage(comments: ReviewComment[], o: { newChat: boolean; labelChars: number }): string {
  const files = [...new Set(comments.map((c) => c.path))].sort((a, b) => a.localeCompare(b));
  const intro = [
    o.newChat ? 'Please revise these files in this project.' : 'Please revise these files from this conversation.',
    `I left ${count(comments.length, 'comment')} on ${count(files.length, 'file')}.`,
    `Each quotes the passage it is about between ${OPEN} and ${CLOSE}, with some of the text around it.`,
    'Find each passage by that text, not by line number: the file may have changed since.',
  ].join(' ');
  let n = 0;
  const items = files.flatMap((file) => comments.filter((c) => c.path === file).sort((a, b) => a.at - b.at).map((c) => [
    `${++n}. ${file}`,
    fenceUntrusted(`${hide(c.prefix)}${OPEN}${hide(c.quote)}${CLOSE}${hide(c.suffix)}`, file, o.labelChars),
    `My comment: ${c.text.trim()}`,
  ].join('\n')));
  return `${intro}\n\n${withUntrustedNotice(items.join('\n\n'))}`;
}
