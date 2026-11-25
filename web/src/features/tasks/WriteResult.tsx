import { Notice } from '../../shared/ui.tsx';
import type { TaskWrite } from './useTaskWrite.ts';

export function WriteResult({ w, what }: { w: TaskWrite; what: string }) {
  if (w.error) return <Notice tone="bad" title="Not saved">{w.error}</Notice>;
  if (!w.saved) return null;
  const bad = w.check && w.check.status !== 'passed';
  return <Notice tone={bad ? 'warn' : 'ok'} title={`${what} saved`}>{w.check ? `The kit's task check: ${w.check.message}` : 'The kit task check is not available in this project.'}</Notice>;
}
