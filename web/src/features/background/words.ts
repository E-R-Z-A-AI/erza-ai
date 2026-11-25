import { AlertTriangle, Ban, CheckCircle2, CircleDashed, Loader2, XCircle } from 'lucide-react';
import type { BackgroundModelChoice, ConsentDecision } from '../../../../contracts/background.ts';
import type { StateLook } from '../../shared/status.ts';

export const DECISIONS: { value: ConsentDecision; label: string }[] = [
  { value: 'allow', label: 'Allow' },
  { value: 'code-only', label: 'Code graph only' },
  { value: 'never', label: 'Never' },
];

export const CHOICE_KINDS: { value: BackgroundModelChoice['kind']; label: string }[] = [
  { value: 'ask', label: 'Ask me first (nothing runs)' },
  { value: 'profile', label: 'One model I pick' },
  { value: 'per-project', label: 'Each project chooses' },
];
export const MIXED_LABEL = 'Cheap and strong accounts (set outside this screen)';

export const TRIGGERS: Record<string, string> = {
  'git-head-moved': 'A commit changed',
  'index-synced': 'Files were indexed',
  'session-settled': 'A chat finished',
  consent: 'You allowed it',
};

export const RUN_LOOK: Record<string, StateLook> = {
  pending: { label: 'Starting', tone: 'live', icon: Loader2, spin: true },
  running: { label: 'Running', tone: 'live', icon: Loader2, spin: true },
  waiting: { label: 'Waiting', tone: 'warn', icon: AlertTriangle },
  finished: { label: 'Done', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: Ban },
};
export const UNKNOWN_RUN: StateLook = { label: 'Unknown', tone: 'neutral', icon: CircleDashed };

export const usd = (n: number): string => `$${n.toFixed(2)}`;
