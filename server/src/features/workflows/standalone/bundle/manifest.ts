export interface BundleManifest {
  bundleFormat: 1;
  bundleId: string;
  audience: string;
  release: number;
  createdAt: string;
  workflowHash: string;
  knowledgeHash: string | null;
  runnerHash: string;
  minNode: string;
  stateVersion: number;
  evals: { cases: number; passed: number; ranAt: string } | null;
  files: { path: string; sha256: string; bytes: number }[];
  keyId: string;
}

export const STATE_VERSION = 1;
export const MANIFEST_FILE = 'manifest.json';
export const SIGNATURE_FILE = 'manifest.sig';
export const TRACKED_FOLDERS = ['runner/', 'closure/', 'knowledge/', 'widget/'];
