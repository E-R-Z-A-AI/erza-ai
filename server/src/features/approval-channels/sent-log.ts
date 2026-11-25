import { isRecord, type Store } from '../../shared/store.ts';
import type { AskKind } from './port.ts';

// No question or data is kept: only what is needed to update the message later.
export interface Sent { ref: string; runId: string; label: string; kind?: AskKind; reminded?: true }
const FILE = 'approval-sent.json';

// Which approvals already went to which channel, so none is sent twice and a closed one gets its message updated.
export class SentLog {
  private readonly store: Store;
  constructor(store: Store) { this.store = store; }

  private read(): Record<string, Sent> { return this.store.readJsonOrAside<Record<string, Sent>>(FILE, {}, isRecord); }

  all(channel: string): Record<string, Sent> {
    return Object.fromEntries(Object.entries(this.read()).filter(([k]) => k.startsWith(`${channel}:`)).map(([k, v]) => [k.slice(channel.length + 1), v]));
  }
  get(channel: string, interruptId: string): Sent | undefined { return this.read()[`${channel}:${interruptId}`]; }
  add(channel: string, interruptId: string, sent: Sent): void { const all = this.read(); all[`${channel}:${interruptId}`] = sent; this.store.writeJson(FILE, all); }
  markReminded(channel: string, interruptId: string): void { const all = this.read(); const k = `${channel}:${interruptId}`; if (all[k]) { all[k] = { ...all[k], reminded: true }; this.store.writeJson(FILE, all); } }
  forget(channel: string, interruptId: string): void { const all = this.read(); delete all[`${channel}:${interruptId}`]; this.store.writeJson(FILE, all); }
  clear(channel: string): void { const all = this.read(); for (const k of Object.keys(all)) if (k.startsWith(`${channel}:`)) delete all[k]; this.store.writeJson(FILE, all); }
}
