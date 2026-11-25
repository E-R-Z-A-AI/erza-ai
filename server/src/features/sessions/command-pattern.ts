import { simpleCommand } from './command-lexer.ts';
import { commandDanger, type DangerCheck } from './danger.ts';

// tail: '' matches the words exactly; 'args' lets anything follow them; 'word' lets the last word go on, then anything follow.
export interface CommandPattern { words: string[]; tail: '' | 'args' | 'word' }

// Arguments that turn some programs dangerous, or reach the never-allowed floor; a rule that lets them follow covers a flagged command.
const PROBES = [
  '-rf /', '-rf .', '--force', '-f', '--hard', '-fd', '-D x', 'publish', 'delete x', 'apply', 'destroy', 'stop x', 'rm -rf /', '-delete',
  'push --force', 'reset --hard', 'clean -fd', 'branch -D x', '777 x', '-EncodedCommand x', '-c rm -rf /', '/c rm -rf /',
  "-e \"require('child_process').execSync('x')\"", '.env', 'release create x', 'nuget push x', '5 rm -rf /',
];
// Flags these arguments after any program alike, so only the check when the rule would answer can tell.
const NEUTRAL = 'true';

const quote = (w: string) => (w === '' || /[\s'"]/.test(w) ? `"${w.replace(/"/g, '\\"')}"` : w);

export const patternText = (p: CommandPattern): string => `${p.words.map(quote).join(' ')}${p.tail === 'args' ? ' …' : p.tail === 'word' ? '*' : ''}`;

const SUBCOMMAND = /^[a-z][\w:-]*$/i;
// The kind of command a session grant or an always-allow is offered for: the program and its subcommand, then anything.
export const commandKind = (words: string[]): CommandPattern => ({ words: words.length > 1 && SUBCOMMAND.test(words[1]!) ? words.slice(0, 2) : words.slice(0, 1), tail: 'args' });

export function parsePattern(text: string): CommandPattern | string {
  const raw = text.trim();
  const args = /\s(…|\.\.\.|\*)$/.exec(raw);
  const word = !args && /\S\*$/.test(raw);
  const body = args ? raw.slice(0, args.index) : word ? raw.slice(0, -1) : raw;
  const words = simpleCommand(body);
  if (!words) return 'Write one plain command, such as npm test or dotnet build …, with no &&, ;, |, >, $, quotes left open or wildcards inside.';
  if (word && words.length < 2) return 'The command name itself must be written out in full.';
  return { words, tail: args ? 'args' : word ? 'word' : '' };
}

export function matches(p: CommandPattern, words: string[]): boolean {
  const n = p.words.length;
  if (p.tail === '' ? words.length !== n : words.length < n) return false;
  return p.words.every((w, i) => (p.tail === 'word' && i === n - 1 ? words[i].startsWith(w) : words[i] === w));
}

// Every argument, and the value of a --flag=value, as a path the person may keep protected.
export const touchesProtected = (words: string[], protects: (target: string) => boolean): boolean =>
  words.slice(1).some((w) => [w, ...w.split('=').slice(1)].some((part) => part !== '' && protects(part)));

// Why this pattern may not become a rule, or null when it may.
export function patternProblem(p: CommandPattern, check: Required<Pick<DangerCheck, 'maxChars' | 'parseChars' | 'protects'>>, kitRunner = false): string | null {
  const fixed = p.words.map(quote).join(' ');
  const found = commandDanger(fixed, check);
  if (found) return `ERZA finds ${fixed} dangerous (${found.reason}), so no rule may allow it.`;
  if (!kitRunner && touchesProtected(p.words, check.protects)) return `${fixed} names a place you keep protected, so no rule may allow it.`;
  if (p.tail === '') return null;
  for (const probe of PROBES) {
    const wider = `${fixed}${p.tail === 'word' ? 'x' : ''} ${probe}`;
    const danger = commandDanger(wider, check);
    if (!danger || commandDanger(`${NEUTRAL} ${probe}`, check)) continue;
    // With a fixed subcommand the rule is already narrow; a flagged command it would cover is still put to the person.
    if (danger.refuse || p.words.length === 1) return `This rule would also cover ${wider}, which ERZA finds dangerous (${danger.reason}). Write the command out further.`;
  }
  return null;
}
