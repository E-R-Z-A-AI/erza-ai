import { TRIAL_MARKS, type TrialMark, type TrialMarkBody, type TrialSessionMark } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';

const FILE = 'trial-marks.json';
type Held = Record<string, TrialSessionMark>;

// The person's own verdict on a finished session, kept beside the sessions in the data folder; nothing leaves the machine.
export class TrialMarks {
  private readonly store: Store;
  private readonly noteChars: number;
  constructor(store: Store, noteChars: number) { this.store = store; this.noteChars = noteChars; }

  all(): Held {
    try {
      const raw = this.store.readJson<unknown>(FILE, {});
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Held : {};
    } catch { return {}; }
  }

  of(sessionId: string): TrialSessionMark | null { return this.all()[sessionId] ?? null; }

  set(sessionId: string, body: Partial<TrialMarkBody>): TrialSessionMark | null {
    const held = this.all();
    if (body.mark === null) { delete held[sessionId]; this.store.writeJson(FILE, held); return null; }
    if (!(TRIAL_MARKS as readonly unknown[]).includes(body.mark)) throw new HttpError(`mark must be one of: ${TRIAL_MARKS.join(', ')}, or null.`);
    if (body.note != null && typeof body.note !== 'string') throw new HttpError('note must be text.');
    const note = (body.note ?? '').trim();
    if (note.length > this.noteChars) throw new HttpError(`A note may be at most ${this.noteChars} characters.`);
    const mark: TrialSessionMark = { mark: body.mark as TrialMark, note: note || null, at: new Date().toISOString() };
    held[sessionId] = mark;
    this.store.writeJson(FILE, held);
    return mark;
  }
}
