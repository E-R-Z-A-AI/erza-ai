import { createHash } from 'node:crypto';
import type { BundleManifest } from '../../workflows/index.ts';
import type { Signer } from './signer.ts';

export type BundleText = string | Buffer;
export const sha256Text = (text: BundleText): string => createHash('sha256').update(typeof text === 'string' ? Buffer.from(text, 'utf8') : text).digest('hex');

export interface ManifestFacts { bundleId: string; audience: string; release: number; workflowHash: string; knowledgeHash: string | null; minNode: string; stateVersion: number; evals: BundleManifest['evals'] }

export function signedManifest(text: Map<string, BundleText>, facts: ManifestFacts, signer: Signer, now: Date): { manifest: BundleManifest; json: string; signature: string } {
  const files = [...text].filter(([f]) => f !== 'manifest.json' && f !== 'manifest.sig').map(([path, body]) => ({ path, sha256: sha256Text(body), bytes: Buffer.byteLength(body) })).sort((a, b) => a.path.localeCompare(b.path));
  const runnerHash = sha256Text(files.filter((f) => f.path.startsWith('runner/')).map((f) => f.sha256).join(''));
  const manifest: BundleManifest = { bundleFormat: 1, ...facts, createdAt: now.toISOString(), runnerHash, files, keyId: signer.keyId };
  const json = `${JSON.stringify(manifest, null, 2)}\n`;
  return { manifest, json, signature: signer.sign(Buffer.from(json, 'utf8')) };
}
