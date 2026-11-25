import {
  AlertTriangle, Ban, CheckCircle2, CircleDashed, Clock, Eye, FileCheck2, Gauge, Hand, HelpCircle, Info, Loader2, MinusCircle, PauseCircle, Settings2, XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { ArtifactOriginKind, SessionStatus, Status } from '../../../contracts/api.ts';

export type Tone = 'ok' | 'bad' | 'warn' | 'live' | 'neutral';

export interface StateLook { label: string; tone: Tone; icon: LucideIcon; spin?: boolean; hint?: string }

export const STATUS: Record<Status, StateLook> = {
  verified: { label: 'Verified', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  warning: { label: 'Warning', tone: 'warn', icon: AlertTriangle },
  stale: { label: 'Stale', tone: 'warn', icon: Clock },
  missing: { label: 'Missing', tone: 'bad', icon: MinusCircle },
  'not-configured': { label: 'Not configured', tone: 'neutral', icon: MinusCircle },
  'not-tested': { label: 'Not checked yet', tone: 'neutral', icon: CircleDashed },
  unknown: { label: 'Unknown', tone: 'neutral', icon: HelpCircle },
  configured: { label: 'Configured', tone: 'neutral', icon: Settings2, hint: 'Wired in settings; not yet seen running' },
  observed: { label: 'Observed', tone: 'live', icon: Eye, hint: 'Seen running in a chat started here' },
};

export const SESSION: Record<SessionStatus, StateLook> = {
  starting: { label: 'Starting', tone: 'live', icon: Loader2, spin: true },
  running: { label: 'Running', tone: 'live', icon: Loader2, spin: true },
  'awaiting-approval': { label: 'Needs your decision', tone: 'warn', icon: Hand },
  cancelling: { label: 'Stopping', tone: 'warn', icon: Loader2, spin: true, hint: 'Cancel requested; waiting for the agent to stop' },
  completed: { label: 'Completed', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: Ban },
  interrupted: { label: 'Interrupted', tone: 'warn', icon: PauseCircle },
  limited: { label: 'Stopped at its limit', tone: 'warn', icon: Gauge, hint: 'Stopped at the limit set for a run nobody watches; not a failure' },
};

// Only a file tool's own report earns "Recorded output"; timing alone never does.
export const ORIGIN: Record<ArtifactOriginKind, StateLook> = {
  agent: { label: 'Recorded output', tone: 'ok', icon: FileCheck2, hint: "A chat's file tool reported writing this file, and it has not changed since" },
  'during-session': { label: 'Observed during a chat', tone: 'neutral', icon: Eye, hint: 'Changed while a chat ran; nothing records that the agent wrote it' },
  recent: { label: 'Recently modified', tone: 'neutral', icon: Clock, hint: 'Changed lately, outside every chat' },
  unknown: { label: 'Unknown origin', tone: 'neutral', icon: HelpCircle },
};

// Not read yet is its own state; "Unknown" would claim it was read and could not be told.
export const READING: StateLook = { label: 'Reading…', tone: 'neutral', icon: Loader2, spin: true, hint: 'Not read yet; this fills in when the read finishes' };

export const SEVERITY: Record<'error' | 'warning' | 'info', StateLook> = {
  error: { ...STATUS.failed, label: 'Error' },
  warning: STATUS.warning,
  info: { label: 'Note', tone: 'neutral', icon: Info },
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');

// A state word this build does not know reads as itself, marked unknown, instead of breaking the screen.
export function lookOf(map: Readonly<Record<string, StateLook>>, key: string | null | undefined): StateLook {
  if (key && Object.hasOwn(map, key)) return map[key];
  return { ...STATUS.unknown, label: key ? capitalize(key) : 'Unknown', hint: key ? `"${key}" is not a state this version knows` : undefined };
}

export const TONE_FILL: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok',
  bad: 'bg-bad-soft text-bad',
  warn: 'bg-warn-soft text-warn',
  live: 'bg-live-soft text-live',
  neutral: 'bg-neutral-soft text-neutral',
};

export const TONE_SOLID: Record<Tone, string> = { ok: 'bg-ok', bad: 'bg-bad', warn: 'bg-warn', live: 'bg-live', neutral: 'bg-rule-strong' };

export const TONE_TEXT: Record<Tone, string> = { ok: 'text-ok', bad: 'text-bad', warn: 'text-warn', live: 'text-live', neutral: 'text-neutral' };
export const TONE_SOFT: Record<Tone, string> = { ok: 'bg-ok-soft', bad: 'bg-bad-soft', warn: 'bg-warn-soft', live: 'bg-live-soft', neutral: 'bg-neutral-soft' };

export const UNANSWERED: StateLook = { label: 'Ended with a problem', tone: 'warn', icon: AlertTriangle, hint: 'An approval expired: nobody answered it' };

// A cancel the runtime never confirmed is not a clean stop, and an expired approval is not a clean finish; the stamp says so.
export const sessionLook = (status: SessionStatus, stop?: 'confirmed' | 'unconfirmed' | null, unanswered?: boolean): StateLook =>
  status === 'cancelled' && stop === 'unconfirmed' ? { ...STATUS.warning, label: 'Stop unconfirmed' } : status === 'completed' && unanswered ? UNANSWERED : lookOf(SESSION, status);
