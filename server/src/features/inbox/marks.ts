import type { Store } from '../../shared/store.ts';

const FILE = 'inbox-dismissed.json';

// An item's id changes when the thing itself changes, so a dismissal never hides a newer problem.
export class InboxMarks {
  private readonly store: Store;
  private readonly max: number;
  private readonly changed: () => void;
  constructor(store: Store, max: number, changed: () => void = () => {}) { this.store = store; this.max = max; this.changed = changed; }

  dismissed(): Set<string> {
    try {
      const raw = this.store.readJson<unknown>(FILE, []);
      return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []);
    } catch { return new Set(); }
  }

  dismiss(id: string): void {
    const kept = [...this.dismissed()].filter((x) => x !== id);
    this.store.writeJson(FILE, [...kept, id].slice(-this.max));
    this.changed();
  }
}
