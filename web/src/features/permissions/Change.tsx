import type { SmallestChange } from '../../../../contracts/api.ts';
import { Notice } from '../../shared/ui.tsx';

export const LINK = 'inline-flex min-h-[44px] items-center font-medium text-live underline';
const RISK = { none: '', loosens: 'This loosens what ERZA allows. You confirm it in the setting.', loosensRisky: 'This is a risky loosening. The setting asks you to confirm it first.' } as const;

export function Change({ change }: { change: SmallestChange }) {
  return (
    <div className="space-y-1.5 rounded-box bg-sunk px-3 py-2 text-note">
      <div><span className="font-medium">Smallest change:</span> {change.action}</div>
      {RISK[change.risk] && <div className="text-muted">{RISK[change.risk]}</div>}
      {change.warning && <Notice tone="warn" title="Before you do">{change.warning}</Notice>}
      <a href={change.link} className={LINK}>Open the setting</a>
    </div>
  );
}
