import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../store.ts';

export interface Handoff {
  conversationId: string;
  chatId: number;
  key: string;
  pseudonym: string;
  locale: string;
  state: 'asked' | 'taken';
  askedAt: number;
  deadline: number;
  takenBy: number | null;
  lastAt: number;
  header: number;
  messageIds: number[];
}

export interface StaffFile { group: number | null; pending: { hash: string; expiresAt: number; tries: number } | null }

const SAFE = /^[A-Za-z0-9_-]{1,80}$/;

// One file per open handoff, so a restart keeps it; the file goes when the handoff or its conversation ends.
export class HandoffStore {
  private readonly dir: string;
  private readonly staffFile: string;
  private readonly daysFile: string;

  constructor(stateDir: string) {
    this.dir = path.join(stateDir, 'handoffs');
    fs.mkdirSync(this.dir, { recursive: true });
    fs.mkdirSync(path.join(stateDir, 'telegram'), { recursive: true });
    this.staffFile = path.join(stateDir, 'telegram', 'staff.json');
    this.daysFile = path.join(stateDir, 'telegram', 'handoff-days.json');
  }

  get(conversationId: string): Handoff | null {
    if (!SAFE.test(conversationId)) return null;
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, `${conversationId}.json`), 'utf8')) as Handoff; } catch { return null; }
  }

  all(): Handoff[] { return fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).flatMap((f) => { const h = this.get(f.slice(0, -5)); return h ? [h] : []; }); }

  save(h: Handoff): void { replaceFile(path.join(this.dir, `${h.conversationId}.json`), JSON.stringify(h)); }

  remove(conversationId: string): void { if (SAFE.test(conversationId)) fs.rmSync(path.join(this.dir, `${conversationId}.json`), { force: true }); }

  // An unreadable file reads as no group paired: the desk then refuses every handoff.
  staff(): StaffFile {
    try { const s = JSON.parse(fs.readFileSync(this.staffFile, 'utf8')) as StaffFile; return { group: typeof s.group === 'number' ? s.group : null, pending: s.pending ?? null }; } catch { return { group: null, pending: null }; }
  }

  saveStaff(s: StaffFile): void { replaceFile(this.staffFile, JSON.stringify(s)); }

  // Handoffs each chat asked for today, kept across a restart; yesterday's counts are dropped.
  asked(chatId: number, day: string): number {
    try { const f = JSON.parse(fs.readFileSync(this.daysFile, 'utf8')) as { day: string; counts: Record<string, number> }; return f.day === day ? f.counts[String(chatId)] ?? 0 : 0; } catch { return 0; }
  }

  forgetChat(chatId: number): void {
    try {
      const f = JSON.parse(fs.readFileSync(this.daysFile, 'utf8')) as { day: string; counts: Record<string, number> };
      if (delete f.counts[String(chatId)]) replaceFile(this.daysFile, JSON.stringify(f));
    } catch { /* nothing kept */ }
  }

  countAsked(chatId: number, day: string): void {
    let counts: Record<string, number> = {};
    try { const f = JSON.parse(fs.readFileSync(this.daysFile, 'utf8')) as { day: string; counts: Record<string, number> }; if (f.day === day) counts = f.counts; } catch { /* a new day */ }
    counts[String(chatId)] = (counts[String(chatId)] ?? 0) + 1;
    replaceFile(this.daysFile, JSON.stringify({ day, counts }));
  }
}
