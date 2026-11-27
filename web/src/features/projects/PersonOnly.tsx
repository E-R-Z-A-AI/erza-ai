import type { ReactNode } from 'react';
import { isRemoteDevice } from '../../shared/remote.ts';
import { Notice } from '../../shared/ui.tsx';

export function PersonOnly({ children }: { children: ReactNode }) {
  if (!isRemoteDevice()) return <>{children}</>;
  return (
    <div className="space-y-2">
      <Notice tone="warn" title="Only on this computer">This change widens what agents may do, so ERZA refuses it from a phone or another device. Open ERZA on the computer itself to change it.</Notice>
      <fieldset disabled className="m-0 min-w-0 border-0 p-0 opacity-60">{children}</fieldset>
    </div>
  );
}
