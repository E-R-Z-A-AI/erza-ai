import type { Segment } from './command-segments.ts';
import type { Rule } from './danger-rules.ts';
import { LAUNCHERS, SCHEDULER_CMDLETS } from './floor-commands.ts';

// Where code is read again at the next login or shell start. The lexer drops backslashes in a path, so Windows folders are matched on the text.
const SHELL_START = /(\$\{?profile\b|profile\.ps1$|(^|[\\/])\.(bashrc|zshrc|bash_profile|zprofile|profile)$)/i;
const STARTUP_FOLDER = /start menu[\\/]+programs[\\/]+startup|shell:(common )?startup/i;
const RUN_KEY = /\b(reg(\.exe)?\s+(add|import)|new-itemproperty|set-itemproperty|nip|sp)\b[^\n]*\\(run|runonce)(\\|\s|$|["'])/i;
const CREATORS = new Set(['new-item', 'ni']);

const writesStart = (s: Segment) => [...s.writes, ...(CREATORS.has(s.cmd) ? s.args : [])].some((w) => SHELL_START.test(w));

export const PERSISTENCE_RULES: Rule[] = [
  { reason: 'writes a file that runs at login or when a shell starts', segment: writesStart, whole: (t) => STARTUP_FOLDER.test(t) },
  { reason: 'adds a task or startup entry that runs later', segment: (s) => SCHEDULER_CMDLETS.has(s.cmd) || (s.cmd === 'schtasks' && s.args.some((a) => /^\/(create|change)$/i.test(a))), whole: (t) => RUN_KEY.test(t) },
  { reason: 'starts a system program that runs or fetches code', segment: (s) => LAUNCHERS.has(s.cmd) },
  { reason: "reaches ERZA's own bridge, token or data folder", refuse: true, whole: (t, check) => !!check.own?.some((p) => p.test(t)) },
];
