import { cmdName, normalize, split } from './command-lexer.ts';
import { allowlistDanger, type Allowlist } from './command-allowlist.ts';
import { collect, type Parsed } from './command-segments.ts';
import type { SurfaceMatcher } from './erza-surface.ts';
import { expandSimple } from './command-expand.ts';
import { softKinds } from './danger-soft.ts';
import { RULES } from './danger-rules.ts';

// Tools whose input is a command line; others in the shell tier (Task, Agent, ExitPlanMode) carry no command to read.
export const COMMAND_TOOLS = new Set(['Bash', 'PowerShell', 'command', 'Monitor']);

// refuse: on the never-allowed floor, refused with no approval offered.
// gate: refused only because an unattended run's allowlist does not name it; the run itself is not on the floor.
// soft: every reason found is a soft kind (a script it wrote that reads clean, a command only the project's kit runner builds); a trusted project or a session grant may allow those.
export interface Danger { reason: string; refuse: boolean; gate?: true; opaque?: true; soft?: string[] }
// parseChars: characters read in all, command text a shell would run again included; protects: whether a path a command
// writes to is one the person keeps protected; strict: nobody can answer a question (an unattended run, a bypassed mode),
// so a command that cannot be read completely is refused; own: patterns for ERZA's own bridge and data (erza-surface.ts);
// runUnreadable: the project lets a strict run proceed with a command that cannot be read; allow: an unattended run, which runs only what the allowlist names.
// dataChars: how much quoted heredoc text written out by cat or tee may come on top of maxChars; unset counts it in maxChars.
export interface DangerCheck { maxChars: number; parseChars: number; dataChars?: number; protects?: (target: string) => boolean; strict?: boolean; runUnreadable?: boolean; own?: SurfaceMatcher[]; allow?: Allowlist;
  // kit: the command is only calls to the project's own kit runner, the one way a command built at run time reads as soft.
  kit?: boolean;
  // inside: the target lies strictly inside the project, the one way a recursive delete reads as soft; followsLinks: the
  // delete goes through a junction under the target, so one there leaves the target outside. posix: the tool runs a POSIX shell.
  inside?: (target: string, followsLinks: boolean) => boolean; posix?: boolean;
  // powershell: the tool runs PowerShell, where a quoted string or a [type] expression on its own is a value, never a command name.
  powershell?: boolean }

const DATA_SINKS = new Set(['cat', 'tee']);

// Quoted heredocs that cat or tee only write out, piped into nothing: file contents, never run by this command.
function literalData(text: string): number {
  const pieces = split(text);
  return pieces.reduce((n, p, i) => n + (DATA_SINKS.has(cmdName(p.words[0].text)) && !pieces[i + 1]?.piped ? p.literal : 0), 0);
}

export const UNREADABLE_REFUSAL = 'ERZA cannot read this command, so it is refused when nobody can answer. Put the code in a file in the project and run that file, or split it into plain commands (in bypass mode a project can let such commands run: Permissions)';

// Why a command must go to the person, in words they read, and whether it is refused outright; null when nothing flags it.
export function commandDanger(command: string, check: DangerCheck): Danger | null {
  const tooLong = (): Danger => ({ reason: 'too long to check completely', refuse: !!check.strict });
  if (command.length > check.maxChars + (check.dataChars ?? 0)) return tooLong();
  const text = normalize(command);
  const data = command.length > check.maxChars ? literalData(text) : 0;
  if (text.length - data > check.maxChars || data > (check.dataChars ?? 0)) return tooLong();
  // PowerShell reads a backtick inside a word as an escape, so the text is read with those taken out as well.
  const texts = [...new Set([text, text.replace(/(?<=\w)`(?=[\w:-])/g, ''), expandSimple(text)])];
  // collect charges every text it reads in full, and that data is never read as commands.
  const parsed: Parsed = { segments: [], left: check.parseChars + data * texts.length };
  for (const t of texts) collect(t, parsed);
  if (parsed.left < 0) return tooLong();
  const { segments } = parsed;
  const hits = RULES.filter((r) => texts.some((t) => r.whole?.(t, check) ?? false) || (r.segment ? segments.some((s) => r.segment!(s, segments, check)) : false));
  const refused = hits.filter((r) => r.refuse);
  const soft = softKinds(hits, segments, check, (t) => commandDanger(t, { ...check, kit: false }));
  if (check.strict && !check.runUnreadable && !soft && hits.some((r) => r.opaque)) return { reason: `${[...new Set(hits.filter((r) => r.opaque).map((r) => r.reason))].join(', ')}: ${UNREADABLE_REFUSAL}`, refuse: true, opaque: true };
  const found = hits.length ? { reason: [...new Set((refused.length ? refused : hits).map((r) => r.reason))].join(', '), refuse: refused.length > 0, ...(soft ? { soft } : {}), ...(hits.some((r) => r.opaque) ? { opaque: true as const } : {}) } : null;
  if (found?.refuse || !check.allow) return found;
  const gate = allowlistDanger(segments, check.allow);
  return gate && found ? { ...found, refuse: true, gate: true } : gate ?? found;
}
