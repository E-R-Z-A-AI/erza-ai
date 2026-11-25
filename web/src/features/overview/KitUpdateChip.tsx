import { RefreshCw } from 'lucide-react';
import type { HarnessLayout, KitSource } from '../../../../contracts/api.ts';
import { useResource } from '../../shared/useResource.ts';
import { stampVersion } from './KitPanel.tsx';

export function KitUpdateChip({ layout, installed, onOpen }: { layout: HarnessLayout; installed: string | null; onOpen: () => void }) {
  const kit = useResource<KitSource>('/api/kit').data;
  if (layout === 'none' || !kit?.available || !kit.version || stampVersion(installed) === kit.version) return null;
  return (
    <button type="button" onClick={onOpen} title={`A newer Agent Harness Kit is ready: ${stampVersion(installed) ?? 'unknown'} to ${kit.version}`}
      className="inline-flex items-center gap-1 rounded-full bg-live-soft px-2 py-0.5 text-meta font-medium text-live hover:brightness-95">
      <RefreshCw aria-hidden className="size-3" />Kit {kit.version} ready
    </button>
  );
}
