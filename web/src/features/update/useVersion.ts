import { useEffect } from 'react';
import type { VersionStatus } from '../../../../contracts/api.ts';
import { settings } from '../../shared/settings.ts';
import { useResource } from '../../shared/useResource.ts';
import { whileVisible } from '../../shared/visible.ts';

export function useVersion() {
  const version = useResource<VersionStatus>('/api/lifecycle/version');
  const { reload } = version;
  useEffect(() => {
    return whileVisible(() => { void reload(); }, settings.versionPollMs);
  }, [reload]);
  return version;
}

export const shortCommit = (commit: string | null | undefined) => commit?.slice(0, 7) ?? null;
