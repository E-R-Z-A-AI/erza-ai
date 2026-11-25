import type { Segment } from './command-segments.ts';
import type { DangerCheck } from './danger.ts';
import { CMD_DELETE, DELETE, OPAQUE_CODE, SCRIPT_RUNNERS, type Rule } from './danger-rules.ts';
import { literals } from './danger-inline.ts';

const OBFUSCATED = /['"]\s*\+\s*['"]|fromCharCode|\bchr\s*\(|\\x[0-9a-f]{2}|base64|b64decode|atob/i;
const TEXT_WRITERS = new Set(['echo', 'printf']);

// What a command wrote into a file: a heredoc it was given, or the text echo or printf printed; null when it cannot be read.
function written(w: Segment): string[] | null {
  if (w.stdin.length) return w.stdin;
  return TEXT_WRITERS.has(w.cmd) ? [w.words.slice(1).filter((a) => !/^-[neE]+$/.test(a)).join(' ')] : null;
}

function clean(text: string, check: DangerCheck, scan: (t: string) => unknown): boolean {
  return scan(text) === null && !OPAQUE_CODE.test(text) && !OBFUSCATED.test(text)
    && !(check.protects && literals(text).some(check.protects)) && !check.own?.some((p) => p.test(text));
}

// Every script this command runs was written in it as text that reads clean; anything else, a script that is itself opaque included, stays a question.
function scriptsClean(all: Segment[], check: DangerCheck, scan: (t: string) => unknown): boolean {
  const runs = all.filter((s) => SCRIPT_RUNNERS.has(s.cmd) && s.args.some((a) => all.some((o) => o !== s && o.writes.includes(a))));
  if (!runs.length) return false;
  return runs.every((s) => s.args.every((a) => all.filter((o) => o !== s && o.writes.includes(a)).every((o) => {
    const bodies = written(o);
    return bodies !== null && bodies.every((b) => clean(b, check, scan));
  })));
}

const MOVES = new Set(['cd', 'chdir', 'pushd', 'popd', 'set-location', 'sl', 'push-location', 'pop-location']);
// A drive only at the start: no wildcard, variable, quote, list, group, escape or provider path (HKCU:, env:) a shell would read.
const PLAIN_PATH = /^(?:[a-z]:[\\/])?[\p{L}\p{N} _.\\/-]+$/iu;
// -Path:x or --opt=x binds a value that the target list would not read.
const BOUND = /^-[^:=]*[:=]/;
const PS_DELETE = new Set(['remove-item', 'ri']);
const targets = (s: Segment) => s.args.filter((a) => !a.startsWith('-') && !(CMD_DELETE.has(s.cmd) && /^\/[a-z]$/i.test(a)));
// PowerShell 5.1's Remove-Item follows a junction inside the folder it deletes; rm in a POSIX shell removes the link only.
const followsLinks = (s: Segment, all: Segment[], check: DangerCheck) => PS_DELETE.has(s.cmd) || !check.posix || all.some((o) => o.cmd === 'powershell' || o.cmd === 'pwsh');

// Every delete names only plain paths inside the project, with no folder change before it to move where they point.
function deletesInside(all: Segment[], check: DangerCheck): boolean {
  if (!check.inside || all.some((s) => MOVES.has(s.cmd))) return false;
  const deletes = all.filter((s) => DELETE.has(s.cmd));
  return deletes.length > 0 && deletes.every((s) => !s.pipedFrom && s.via === null && !s.args.some((a) => BOUND.test(a)) && targets(s).length > 0
    && targets(s).every((t) => PLAIN_PATH.test(t) && check.inside!(t, followsLinks(s, all, check))));
}

// The reasons found when each is a kind that may be allowed ahead of time here, else null.
export function softKinds(hits: Rule[], all: Segment[], check: DangerCheck, scan: (t: string) => unknown): string[] | null {
  if (!hits.length) return null;
  for (const r of hits) {
    if (!r.soft || (r.soft === 'kit' && !check.kit) || (r.soft === 'body' && !scriptsClean(all, check, scan)) || (r.soft === 'inside' && !deletesInside(all, check))) return null;
  }
  return [...new Set(hits.map((r) => r.reason))];
}
