import type { CardCost, CardCostsResponse } from '../../../../../contracts/estimate.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { useResource } from '../../../shared/useResource.ts';
import { estimatesPath } from '../estimateApi.ts';

export function useCardCosts(projectId: string): Map<string, CardCost> {
  const costs = useResource<CardCostsResponse>(estimatesPath(projectId));
  useLiveRefresh(['board-changed'], () => { void costs.reload(); });
  return new Map((costs.data?.cards ?? []).map((c) => [c.cardId, c]));
}
