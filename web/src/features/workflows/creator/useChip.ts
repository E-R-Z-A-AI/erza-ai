import { useState } from 'react';

const KEY = 'acc-workflow-step-chip';

export function useChip(valid: string[]): [string, (id: string) => void] {
  const [id, setId] = useState(() => { try { return localStorage.getItem(KEY) ?? 'all'; } catch { return 'all'; } });
  const set = (next: string) => { setId(next); try { localStorage.setItem(KEY, next); } catch { /* kept for this visit only */ } };
  return [valid.includes(id) ? id : 'all', set];
}
