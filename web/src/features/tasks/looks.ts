import { Ban, CheckCircle2, CircleDashed, Eye, Loader2 } from 'lucide-react';
import { claimsDone, type EvidenceState, type TaskClaim } from '../../../../contracts/api.ts';
import { STATUS, type StateLook, type Tone } from '../../shared/status.ts';

// Missing evidence matters only once a task claims to be finished; "Verified" stays for integration runs.
export function evidenceLook(state: string, evidence: EvidenceState | string): StateLook {
  const done = claimsDone(state);
  switch (evidence) {
    case 'fresh': return { ...STATUS.verified, label: 'Fresh', hint: 'The last accept passed and the files under writes are unchanged since' };
    case 'stale': return { ...STATUS.stale, tone: done ? 'bad' : 'warn', hint: 'Files under writes changed after the last passing accept' };
    case 'failed': return { ...STATUS.failed, hint: 'The last accept run failed' };
    case 'none': return done ? { ...STATUS.missing, hint: 'Claims review or done with no accept run' } : STATUS['not-tested'];
    default: return { ...STATUS.unknown, hint: 'Recorded without a fingerprint, or the report is not loaded' };
  }
}

export function claimHint(claim: TaskClaim): string {
  return [`Claimed by ${claim.agent}`, claim.model, claim.session && `session ${claim.session}`, claim.parent && `lead ${claim.parent}`, claim.expires && `until ${claim.expires}`].filter(Boolean).join(', ');
}

// A lease that ran out holds nothing: any agent may take the task over, so it reads as a warning rather than as held.
export function staleClaimLook(claim: TaskClaim): StateLook {
  return { ...STATUS.stale, label: `${claim.agent}, stale`, hint: `${claimHint(claim)}. The lease ran out; another agent may take the task over.` };
}

export const EVIDENCE_FILTERS = ['Fresh', 'Stale', 'Failed', 'Missing', 'Not checked yet', 'Unknown'];

const TASK_TONE: Record<string, Tone> = { blocked: 'bad', review: 'neutral', done: 'ok', active: 'live', claimed: 'live', cancelled: 'neutral', draft: 'neutral', ready: 'neutral' };

export function taskLook(state: string): StateLook {
  const tone = (Object.hasOwn(TASK_TONE, state) ? TASK_TONE[state] : undefined) ?? 'neutral';
  const icon = state === 'blocked' ? Ban : state === 'done' ? CheckCircle2 : state === 'review' ? Eye : state === 'active' || state === 'claimed' ? Loader2 : CircleDashed;
  return { label: state ? state[0].toUpperCase() + state.slice(1) : 'Unknown', tone, icon };
}
