import { z } from 'zod';

const profileId = z.string().min(1).max(120);
const usd = z.number().finite().min(0);

export const BackgroundModelChoiceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('ask') }),
  z.strictObject({ kind: z.literal('profile'), profileId }),
  z.strictObject({ kind: z.literal('mixed'), cheapProfileId: profileId, strongProfileId: profileId, monthlyCapUsd: usd }),
  z.strictObject({ kind: z.literal('per-project') }),
]);
export type BackgroundModelChoice = z.infer<typeof BackgroundModelChoiceSchema>;

export const BackgroundSettingSchema = z.strictObject({ choice: BackgroundModelChoiceSchema, monthlyCapUsd: usd.nullable(), paused: z.boolean() });
export type BackgroundSetting = z.infer<typeof BackgroundSettingSchema>;

export const CONSENT_DECISIONS = ['allow', 'code-only', 'never'] as const;
export type ConsentDecision = (typeof CONSENT_DECISIONS)[number];
export const ConsentAnswerSchema = z.strictObject({ decision: z.enum(CONSENT_DECISIONS), model: BackgroundModelChoiceSchema.optional() });

export interface ConsentPlan { reads: string[]; sendsTo: string | null; estimatedUsd: number | null }
// model 'ask' on a consent means the global choice applies.
export interface ProjectConsent { projectId: string; decidedAt: string; decision: ConsentDecision; model: BackgroundModelChoice; shownPlan: ConsentPlan }
export interface BackgroundSpend { month: string; spentUsd: number; capUsd: number | null; paused: boolean }
export interface BackgroundRunView { runId: string; projectId: string | null; trigger: string | null; status: string; spentUsd: number; priced: boolean; failure: string | null; startedAt: string; finishedAt: string | null }
export interface BackgroundResponse { setting: BackgroundSetting; spend: BackgroundSpend; reserveUsd: number; consents: ProjectConsent[]; runs: BackgroundRunView[] }
export interface BackgroundProjectSpend { month: string; capUsd: number | null; projects: { projectId: string; spentUsd: number }[] }
