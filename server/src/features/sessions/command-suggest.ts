import path from 'node:path';
import type { AuditRow } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { commandKind, parsePattern, patternText } from './command-pattern.ts';
import { simpleCommand } from './command-lexer.ts';

// unfit: one of the commands behind the kind could not be offered itself (a URL, a secret, a path out, a flagged command).
export interface Tally { times: number; sessions: Set<string>; denied: boolean; unfit: boolean }

// The person's own answers as the approval log records them: "shell · Bash: <command> · <reason>". A danger note after
// the reason, or a command clipped with "…", leaves the row out.
const PERSON = /^shell · (?:Bash|PowerShell|command): (.*) · (Allowed in ERZA\.|Denied in ERZA\.|Refused in ERZA\. .*|Allowed for this session in ERZA: .*)$/;

export const isAnswer = (r: AuditRow): boolean => r.actor === 'person' && r.action === 'approval decided' && Boolean(r.sessionId);

// The person's answers keyed by the kind of command (program and subcommand), so npm test and npm test -- x count together.
export function tallyAnswers(rows: AuditRow[], since: number, fits: (exact: string) => boolean = () => true): Map<string, Tally> {
  const out = new Map<string, Tally>();
  for (const r of rows) {
    if (!isAnswer(r) || !r.sessionId || Date.parse(r.at) < since) continue;
    const m = PERSON.exec(r.detail);
    if (!m || m[1].includes('…')) continue;
    const words = simpleCommand(m[1]);
    if (!words) continue;
    const key = patternText(commandKind(words));
    const t = out.get(key) ?? { times: 0, sessions: new Set<string>(), denied: false, unfit: false };
    if (!fits(patternText({ words, tail: '' }))) t.unfit = true;
    if (m[2] === 'Denied in ERZA.' || m[2].startsWith('Refused in ERZA.')) t.denied = true;
    else { t.times++; t.sessions.add(r.sessionId); }
    out.set(key, t);
  }
  return out;
}

const URL = /^[a-z][\w+.-]*:\/\/|^www\./i;
const PATHLIKE = /^~|^[a-z]:[\\/]|^[\\/]|(^|[\\/])\.\.([\\/]|$)/i;

// Never offered for a URL, a value that looks like a secret, or a path that leads out of the project.
export function offerable(key: string, root: string): boolean {
  const p = parsePattern(key);
  if (typeof p === 'string' || patternText(p) !== key) return false;
  return p.words.slice(1).every((w) => [w, ...w.split('=').slice(1)].every((part) => {
    if (URL.test(part) || part.includes('•') || redactSecrets(part).redacted > 0) return false;
    if (!PATHLIKE.test(part)) return true;
    if (part.startsWith('~')) return false;
    const full = path.resolve(root, part);
    return full === path.resolve(root) || full.startsWith(path.resolve(root) + path.sep);
  }));
}
