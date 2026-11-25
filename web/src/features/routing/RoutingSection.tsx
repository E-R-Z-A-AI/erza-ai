import type { CatalogResponse, RoutingPolicyResponse } from '../../../../contracts/api.ts';
import { Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { MyRules } from './MyRules.tsx';
import { POLICY_PATH, savePatch } from './routingApi.ts';
import { PolicyView } from './PolicyView.tsx';
import { ReportView } from './ReportView.tsx';
import { TestRequest } from './TestRequest.tsx';
import { TierModels } from './TierModels.tsx';

export function RoutingSection({ projectId }: { projectId: string | null }) {
  const policy = useResource<RoutingPolicyResponse>(POLICY_PATH);
  const catalog = useResource<CatalogResponse>('/api/models/catalog');
  if (policy.error) return <Notice tone="bad" title="Routing did not load">{policy.error}</Notice>;
  if (!policy.data || !catalog.data) return null;
  return (
    <div className="space-y-4">
      <PolicyView data={policy.data} onSaved={(next) => { policy.replace(next); void catalog.reload(); }} />
      <MyRules rules={policy.data.file.settings.myRules ?? []} instructions={policy.data.file.settings.instructions ?? ''} tiers={policy.data.policy.tiers}
        onSave={async (change) => policy.replace(await savePatch({ ...policy.data!.file.settings, ...change }, false))} />
      <TierModels policy={policy.data} catalog={catalog.data} onChanged={() => { void catalog.reload(); void policy.reload(); }} />
      {projectId && <TestRequest projectId={projectId} />}
      <ReportView />
    </div>
  );
}
