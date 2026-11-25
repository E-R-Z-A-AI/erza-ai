import fs from 'node:fs';
import path from 'node:path';
import type { BundleManifest } from './manifest.ts';
import type { Verified } from './verify.ts';

export interface Readiness {
  ready: boolean;
  reasons: string[];
  release?: number;
  bundleId?: string;
  workflowHash?: string;
  knowledgeHash?: string | null;
  runnerHash?: string;
  keyId?: string;
}

// channels: what keeps a listed chat channel from answering, in words such as "telegram conflict".
export interface ReadyInputs { verified: Verified; missing: string[]; stateDir: string; pack: { ok: boolean; reason: string } | null; channels?: string[] }

export const versionsOf = (m: BundleManifest) => ({ release: m.release, bundleId: m.bundleId, workflowHash: m.workflowHash, knowledgeHash: m.knowledgeHash, runnerHash: m.runnerHash, keyId: m.keyId });

function writable(dir: string): boolean {
  const probe = path.join(dir, `.ready-${process.pid}`);
  try { fs.writeFileSync(probe, ''); fs.unlinkSync(probe); return true; } catch { return false; }
}

// Names only, never a value, and no call to the model provider.
export function readiness(i: ReadyInputs): Readiness {
  const reasons: string[] = [];
  if (!i.verified.ok) reasons.push(`The bundle did not verify: ${i.verified.reason}`);
  if (i.missing.length) reasons.push(`These are not set: ${i.missing.join(', ')}.`);
  if (!writable(i.stateDir)) reasons.push('The state folder is not writable.');
  if (i.pack && !i.pack.ok) reasons.push(`The knowledge pack could not be loaded: ${i.pack.reason}`);
  reasons.push(...(i.channels ?? []));
  return { ready: reasons.length === 0, reasons, ...(i.verified.ok ? versionsOf(i.verified.manifest) : {}) };
}
