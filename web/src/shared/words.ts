// One plain word per idea, the same on every screen:
//   connection: an MCP server ERZA can reach; it gives agents tools.
//   test: start or call it once to read its tool list; no tool is called.
//   trust: allow something a repository defined to run on this machine.
//   turn on (for a project): new chats in that project get it; turn off undoes that.
//   approve: accept its tools or files as they are now; a later change holds it back until you look again.
//   details: the technical facts, collapsed until asked for.
//   consent: your OK for ERZA to send requests to a host off this computer; one per model service host.
//   use it for: point a model job at a model service.
//   yours: a pack you made from a repository link; the others ship with ERZA and only change with it.
export const WORDS = {
  test: 'Test it',
  testAgain: 'Test again',
  trust: 'Trust it',
  turnOn: 'Turn on',
  turnOff: 'Turn off',
  details: 'Details',
  giveConsent: 'Give consent',
  withdrawConsent: 'Withdraw consent',
  useFor: 'Use it for',
  useForNote: 'These are the jobs ERZA does itself with a model: search by meaning, text from recordings and scans, quick answers, typed decisions. They are not every job an agent can do; the model an agent works with is chosen under Agents and Personas.',
  on: 'On',
  off: 'Off',
  yours: 'Yours',
} as const;

const BLOCK_LINE = /^\s*([-*+]\s|\d+[.)]\s|#{1,6}\s|>|\||```|---)/;

// Kit text is wrapped at a fixed width: a single newline inside a paragraph is a space, a blank line or a list item still breaks.
export function flowLines(text: string): string {
  const out: string[] = [];
  let fenced = false;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (line.trimStart().startsWith('```')) fenced = !fenced;
    const prev = out.at(-1);
    const joins = !fenced && prev !== undefined && prev.trim() !== '' && line.trim() !== '' && !BLOCK_LINE.test(line) && !prev.trimStart().startsWith('```');
    if (joins) out[out.length - 1] = `${prev.trimEnd()} ${line.trim()}`; else out.push(line);
  }
  return out.join('\n');
}

// A local profile id is local:<provider>:<model>; people read the model.
export const profileName = (id: string): string => (id.startsWith('local:') ? id.slice(id.indexOf(':', 'local:'.length) + 1) || id : id);
