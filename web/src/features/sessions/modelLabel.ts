import type { SessionRecord } from '../../../../contracts/api.ts';

const GENERIC = new Set(['default', '']);

export function modelLabel(r: Pick<SessionRecord, 'model' | 'requestedModel' | 'observedModel'>): string | null {
  const m = [r.observedModel, r.model, r.requestedModel].find((x) => x && !GENERIC.has(x.toLowerCase()));
  return m ?? null;
}

export const runtimeWithModel = (runtime: string, r: Pick<SessionRecord, 'model' | 'requestedModel' | 'observedModel'>): string => {
  const m = modelLabel(r);
  return m ? `${runtime} · ${m}` : runtime;
};
