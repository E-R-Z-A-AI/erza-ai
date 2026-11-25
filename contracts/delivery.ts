export type DeploymentMode = 'client' | 'hosted' | 'client-account';
export const DEPLOYMENT_MODES: readonly DeploymentMode[] = ['client', 'hosted', 'client-account'];

export interface DeliveryClient { id: string; name: string; createdAt: string }
// The usage token itself stays in the vault; hasUsageToken only says one is kept.
export interface DeliveryDeployment { id: string; clientId: string; workflowId: string | null; audience: string; url: string; mode: DeploymentMode; hasUsageToken: boolean; createdAt: string }

export interface UsageCounts {
  day: string;
  release: number;
  conversations: number;
  messages: number;
  answered: number;
  notFound: number;
  guardRefused: Record<string, number>;
  limited: number;
  failed: number;
  tokens: Record<string, { input: number; output: number }>;
  thumbs: { up: number; down: number };
  latencyP50Ms: number | null;
  latencyP95Ms: number | null;
  evals?: { cases: number; passed: number; ranAt: string };
}
export interface UsageDay { deploymentId: string; day: string; release: number; counts: UsageCounts; costUsd: number | null; pulledAt: string }

export interface FeedbackItem { kind: 'not-found' | 'thumbs-down'; question: string; answer: string | null; day: string }
export interface DraftEvalCase { kind: 'answer'; name: string; turns: string[]; expect: { found: boolean } }
export interface DeliveryFeedback { id: string; deploymentId: string; importedAt: string; items: FeedbackItem[]; drafts: DraftEvalCase[]; missing: string[] }

export interface DeliveryOverview { clients: DeliveryClient[]; deployments: DeliveryDeployment[] }
export interface DeploymentDetail { deployment: DeliveryDeployment; usage: UsageDay[]; feedback: DeliveryFeedback[] }
