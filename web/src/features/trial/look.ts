import { CircleAlert, CircleCheck, CircleX, Contrast, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { TrialMark, TrialReading } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

export const MARK: Record<TrialMark, StateLook> = {
  useful: { label: 'Useful', tone: 'ok', icon: ThumbsUp },
  partly: { label: 'Partly', tone: 'warn', icon: Contrast },
  wasted: { label: 'Wasted', tone: 'bad', icon: ThumbsDown },
};

// ERZA's reading wears circles, the person's mark thumbs, so the two are never mistaken for each other.
export const READING_LOOK: Record<TrialReading, StateLook> = {
  useful: { label: 'Probably useful', tone: 'ok', icon: CircleCheck },
  mixed: { label: 'Mixed', tone: 'warn', icon: CircleAlert },
  wasted: { label: 'Probably wasted', tone: 'bad', icon: CircleX },
};
