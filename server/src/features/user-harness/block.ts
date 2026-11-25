export const START = '<!-- erza:start -->';
export const END = '<!-- erza:end -->';

export type BlockState = 'absent' | 'present' | 'changed' | 'unbalanced';

const eolOf = (text: string) => (/\r?\n/.exec(text)?.[0] === '\r\n' ? '\r\n' : '\n');
const lf = (text: string) => text.replace(/\r\n/g, '\n');

export const renderBlock = (serverName: string, eol = '\n'): string => [
  START,
  '## My projects (ERZA)',
  `ERZA, a local app on this computer, keeps my projects. Its read-only tools are the \`${serverName}\` MCP server.`,
  '- To find which project I mean, call `list_projects` first.',
  '- Before grepping other repos, call `search_everything` or `project_knowledge_search`.',
  '- If a tool says ERZA is not running, tell me instead of retrying.',
  END,
].join(eol);

interface Found { start: number; end: number }

// null: no block; throws when the markers do not form exactly one pair.
function locate(text: string): Found | null {
  const starts = text.split(START).length - 1;
  const ends = text.split(END).length - 1;
  if (!starts && !ends) return null;
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (starts !== 1 || ends !== 1 || end < start) throw new Error(`The markers ${START} and ${END} in the file are not one balanced pair; fix or remove them by hand.`);
  return { start, end: end + END.length };
}

export function blockState(text: string, serverName: string): BlockState {
  let found: Found | null;
  try { found = locate(text); } catch { return 'unbalanced'; }
  if (!found) return 'absent';
  return lf(text.slice(found.start, found.end)) === lf(renderBlock(serverName)) ? 'present' : 'changed';
}

// Everything outside the markers stays byte for byte; a new block is appended after a blank line.
export function withBlock(text: string, serverName: string): string {
  const eol = eolOf(text);
  const block = renderBlock(serverName, eol);
  const found = locate(text);
  if (found) return text.slice(0, found.start) + block + text.slice(found.end);
  if (!text) return block + eol;
  return text + (/\n$/.test(text) ? '' : eol) + eol + block + eol;
}

// Takes the blank line and the line break that insertion added around the block, nothing else.
export function withoutBlock(text: string): string {
  const found = locate(text);
  if (!found) return text;
  const eol = eolOf(text);
  let { start, end } = found;
  if (text.startsWith(eol, end)) end += eol.length;
  const before = text.slice(0, start);
  if (before.endsWith(eol + eol)) start -= eol.length;
  return text.slice(0, start) + text.slice(end);
}
