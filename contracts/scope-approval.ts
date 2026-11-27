// A kit task's request to write outside its contract, shown to the owner as one decision.
export interface ScopePathCheck { path: string; ok: boolean; why: string | null }

export interface ScopeRequest {
  projectId: string; cardId: string; ref: string; taskTitle: string; since: string;
  reason: string; branch: string | null; fingerprint: string;
  paths: ScopePathCheck[];
  writesBefore: string[];
  diff: string;
  // Why it cannot be approved right now; null when it can.
  blocker: string | null;
  baseBranch: string | null;
}

export interface ScopeRequestResponse { request: ScopeRequest | null }
export interface ScopeApproveBody { paths?: string[] }
export interface ScopeDeclineBody { reason?: string }
export interface ScopeApproved { commit: string; branch: string; paths: string[]; ref: string }
