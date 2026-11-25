import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { TelegramConfig } from '../config.ts';
import type { HandoffStore } from './store.ts';

const CODE_BYTES = 12;
const hash = (code: string): string => createHash('sha256').update(code).digest('hex');

// The operator's one-time code: kept only as a hash, with a life and a try limit.
export function issueCode(store: HandoffStore, config: TelegramConfig, now = Date.now()): string {
  const code = randomBytes(CODE_BYTES).toString('base64url');
  store.saveStaff({ ...store.staff(), pending: { hash: hash(code), expiresAt: now + config.pairMs, tries: config.pairTries } });
  return code;
}

export function tryCode(store: HandoffStore, code: string, groupId: number, now = Date.now()): boolean {
  const s = store.staff();
  const p = s.pending;
  if (!p) return false;
  if (p.expiresAt <= now) { store.saveStaff({ ...s, pending: null }); return false; }
  const given = Buffer.from(hash(code), 'hex');
  if (timingSafeEqual(given, Buffer.from(p.hash, 'hex'))) { store.saveStaff({ group: groupId, pending: null }); return true; }
  store.saveStaff({ ...s, pending: p.tries > 1 ? { ...p, tries: p.tries - 1 } : null });
  return false;
}

export const pairingOpen = (store: HandoffStore, now = Date.now()): boolean => { const p = store.staff().pending; return !!p && p.expiresAt > now; };
