import fs from 'node:fs';
import path from 'node:path';
import type { AfterChange, SessionEvent } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { scanSession } from './checked.ts';

export interface KitCheck { at: string; command: string; exit: number | null; passed: boolean }

// The checks the kit ran and recorded in this checkout (.agents/metrics/events.jsonl), oldest first; only check lines are parsed.
export function kitChecks(root: string): KitCheck[] {
  const found: KitCheck[] = [];
  for (const name of ['events.1.jsonl', 'events.jsonl']) {
    let text: string;
    try { text = fs.readFileSync(path.join(root, '.agents/metrics', name), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.includes('"hook":"check"')) continue;
      try {
        const e = JSON.parse(line) as { time?: unknown; command?: unknown; exit?: unknown; decision?: unknown };
        if (typeof e.time !== 'string') continue;
        found.push({ at: e.time, command: redactSecrets(String(e.command ?? '')).text, exit: typeof e.exit === 'number' ? e.exit : null, passed: e.decision === 'passed' });
      } catch { /* a line cut short while it was written */ }
    }
  }
  return found.sort((a, b) => a.at.localeCompare(b.at));
}

// Whether a check ran after the session's last change to code: one the kit recorded with its exit code, else one the
// session ran itself. Null when the session changed no code.
export function afterChange(events: SessionEvent[], o: { extra: string[]; root: string; complete: boolean }): AfterChange | null {
  const scan = scanSession(events, o);
  if (!scan.changed.size) return null;
  const since = Date.parse(scan.lastEditAt);
  const kit = kitChecks(o.root).filter((k) => Date.parse(k.at) >= since).at(-1);
  if (kit) return { ran: 'yes', source: 'kit', command: kit.command, exit: kit.exit, passed: kit.passed, at: kit.at };
  const own = scan.last;
  if (own && !own.hidden) return { ran: 'yes', source: 'session', command: own.command, exit: null, passed: own.ok, at: own.at };
  // Piped output, or events the record had to drop: a check may have run that cannot be read.
  if (own?.hidden || !o.complete) return { ran: 'unknown', source: own ? 'session' : null, command: own?.command ?? null, exit: null, passed: null, at: own?.at ?? null };
  return { ran: 'no', source: null, command: null, exit: null, passed: null, at: null };
}
