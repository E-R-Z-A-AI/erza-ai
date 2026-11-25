import { Archive, CheckCircle2, CircleDot, Clock, Equal, FileText, GitMerge, Lock, PenLine, Plus, RefreshCw } from 'lucide-react';
import type { KitPlanAction, KitProject } from '../../../../contracts/api.ts';
import { STATUS, type StateLook } from '../../shared/status.ts';

// A column is looked up by its README header, whatever its case: the kit's tables are written by hand.
export const column = (row: Record<string, string> | null, name: string): string => {
  if (!row) return '';
  const key = Object.keys(row).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? row[key] : '';
};

// Spec status words are the repository's own; they read as written, and a spec with no README row says so.
export function specLook(listed: Record<string, string> | null, own: string | null = null): StateLook {
  if (!listed) return { ...STATUS.warning, label: 'Not listed', hint: 'No row for this spec in specs/README.md; doctor requires one' };
  const status = column(listed, 'Status') || own;
  if (!status) return { ...STATUS.unknown, label: 'No status', hint: 'Neither the README row nor the spec has a Status' };
  const label = specStatusWord(status);
  const hint = label === status ? undefined : status;
  if (/^(built|done|shipped|implemented|complete)/i.test(status)) return { label, tone: 'ok', icon: CheckCircle2, hint };
  if (/^draft/i.test(status)) return { label, tone: 'neutral', icon: PenLine, hint };
  return { label, tone: 'neutral', icon: FileText, hint };
}

// The chip holds the word; any detail after it ("built (S02-AC1, AC2)") is shown whole, once, where it can wrap.
export const specStatusWord = (status: string): string => /^[^\s(:,;—]+/.exec(status.trim())?.[0] ?? status;
export function specStatusDetail(listed: Record<string, string> | null, own: string | null): string | null {
  const status = (listed ? column(listed, 'Status') : '') || own || '';
  return status && specStatusWord(status) !== status.trim() ? status.trim() : null;
}

// The decision template's own vocabulary: OPEN, or SETTLED by someone on a date; a superseded one moves to archive/.
export function decisionLook(status: string): StateLook {
  if (/^settled/i.test(status)) return { label: 'Settled', tone: 'ok', icon: CheckCircle2, hint: status };
  if (/^open/i.test(status)) return { label: 'Open', tone: 'warn', icon: CircleDot, hint: status };
  if (/supersed/i.test(status)) return { label: 'Superseded', tone: 'neutral', icon: Archive, hint: status };
  return status ? { label: status, tone: 'neutral', icon: FileText } : { ...STATUS.unknown, label: 'No status' };
}

const STREAM: Record<string, StateLook> = {
  open: { label: 'Open', tone: 'neutral', icon: CircleDot },
  'waiting-owner': { ...STATUS.warning, label: 'Waiting owner' },
  blocked: { ...STATUS.failed, label: 'Blocked' },
};
export const streamLook = (status: string | undefined): StateLook => (status && Object.hasOwn(STREAM, status) ? STREAM[status] : { ...STATUS.unknown, label: status || 'No status' });

export function kitProjectLook(p: KitProject): StateLook {
  if (p.behind === null) return { ...STATUS.unknown, hint: p.stamp ? `${p.stamp} is not a commit this kit's history holds` : 'No .claude/harness-kit.version stamp' };
  if (p.behind === 0) return { label: 'Current', tone: 'ok', icon: CheckCircle2 };
  return { label: `${p.behind} behind`, tone: 'warn', icon: Clock, hint: `${p.behind} kit commit${p.behind === 1 ? '' : 's'} since this project's install` };
}

export const PLAN: Record<KitPlanAction, StateLook & { title: string; note: string }> = {
  replace: { label: 'Replaced', tone: 'warn', icon: RefreshCw, title: 'Replaced', note: 'Engine files that differ from the kit; the kit copy overwrites them.' },
  add: { label: 'Added', tone: 'neutral', icon: Plus, title: 'Added', note: 'Kit files this project does not have yet.' },
  merge: { label: 'Merged', tone: 'neutral', icon: GitMerge, title: 'Merged', note: "Hook wiring: the kit's entries are added once and superseded kit entries removed; every other key stays." },
  same: { label: 'Unchanged', tone: 'neutral', icon: Equal, title: 'Unchanged engine', note: 'Engine files already identical to the kit.' },
  keep: { label: 'Kept', tone: 'neutral', icon: Lock, title: 'Kept', note: 'Files this repository filled in; an update never touches them.' },
};
