export type Exposure = 'local' | 'token';
export type ManifestRisk = 'send' | 'delete' | 'share' | 'pay' | 'publish';

export interface NodeReach {
  type: string;
  needs: string[];
  connections: { connectionId: string; scopes: string[] }[];
  // Host names only. '*' means the address is computed at run time: any host the policy allows, never a private or metadata address.
  hosts: string[];
  secrets: string[];
  paths: string[];
  profiles: string[];
  tools: string[];
  workflows: string[];
  risk: ManifestRisk | null;
  code: boolean;
  inbound: Exposure | null;
  untrusted: boolean;
  outbound: boolean;
  spendCapUsd: number | null;
}

export interface PermissionManifest {
  v: 1;
  connections: { connectionId: string; scopes: string[] }[];
  hosts: string[];
  secrets: string[];
  paths: string[];
  profiles: string[];
  risky: { nodeId: string; risk: ManifestRisk }[];
  inbound: Exposure;
  code: boolean;
  threeWayOff: boolean;
  workflows: string[];
  tools: { nodeId: string; key: string }[];
  untrusted: string[];
  outbound: string[];
  privateData: boolean;
  spendCapUsd: number | null;
  nodes: Record<string, NodeReach>;
}

export interface ManifestDiff { widened: (keyof PermissionManifest)[]; added: Partial<PermissionManifest> }
export interface ManifestApproval { versionId: string; hash: string; approvedBy: string; approvedAt: string; widened: (keyof PermissionManifest)[]; threeWayOff: boolean }
// A saved version that reaches more than the one running and waits for a person.
export interface HeldVersion { workflowId: string; workflowName: string; versionId: string; number: number; hash: string; diff: ManifestDiff; since: string }
export type PublishApproval = 'granted' | 'required';
export interface ManifestView { manifest: PermissionManifest; hash: string; approval: ManifestApproval | null }
export interface DraftManifestResponse { manifest: PermissionManifest; hash: string; diff: ManifestDiff }
