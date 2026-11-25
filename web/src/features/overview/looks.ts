import { AlertTriangle, Ban, CheckCircle2, Clock, Loader2, MinusCircle, XCircle } from 'lucide-react';
import type { OperationStatus } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

export { SEVERITY } from '../../shared/status.ts';

export const OPERATION: Record<OperationStatus, StateLook> = {
  running: { label: 'Running', tone: 'live', icon: Loader2, spin: true },
  passed: { label: 'Passed', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  error: { label: 'Error', tone: 'bad', icon: AlertTriangle },
  timeout: { label: 'Timed out', tone: 'bad', icon: Clock },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: Ban },
  'not-installed': { label: 'Not installed', tone: 'neutral', icon: MinusCircle },
};
