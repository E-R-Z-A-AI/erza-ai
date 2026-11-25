import { createHash, verify } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { keyIdOf, publicKeyOf } from './keys.ts';
import { MANIFEST_FILE, SIGNATURE_FILE, STATE_VERSION, TRACKED_FOLDERS, type BundleManifest } from './manifest.ts';

export interface VerifyOptions { trustedKeys: string[]; requireSignature: boolean; deployment: string | null; requireDeployment: boolean }
export type Verified = { ok: true; manifest: BundleManifest; signed: boolean } | { ok: false; reason: string };

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const fail = (reason: string): Verified => ({ ok: false, reason });

function listFiles(root: string, rel: string): string[] {
  const dir = path.join(root, rel);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(root, `${rel}${e.name}/`) : [`${rel}${e.name}`]));
}

export function verifyBundle(root: string, o: VerifyOptions): Verified {
  let manifestBytes: Buffer;
  try { manifestBytes = fs.readFileSync(path.join(root, MANIFEST_FILE)); } catch { return fail('The bundle has no manifest.json, so it cannot be verified.'); }
  let manifest: BundleManifest;
  try { manifest = JSON.parse(manifestBytes.toString('utf8')) as BundleManifest; } catch { return fail('manifest.json is not valid JSON.'); }
  if (manifest.bundleFormat !== 1 || !Array.isArray(manifest.files)) return fail('manifest.json is not a bundle manifest this runner knows.');
  for (const f of manifest.files) {
    let bytes: Buffer;
    try { bytes = fs.readFileSync(path.join(root, f.path)); } catch { return fail(`${f.path} is listed in the manifest but is missing.`); }
    if (bytes.length !== f.bytes || sha256(bytes) !== f.sha256) return fail(`${f.path} does not match the manifest; the bundle was changed.`);
  }
  const listed = new Set(manifest.files.map((f) => f.path));
  for (const folder of TRACKED_FOLDERS) {
    const extra = listFiles(root, folder).find((f) => !listed.has(f));
    if (extra) return fail(`${extra} is not in the manifest; the bundle was changed.`);
  }
  let signed = false;
  if (o.trustedKeys.length) {
    const key = o.trustedKeys.find((k) => keyIdOf(k) === manifest.keyId);
    if (!key) return fail(`The bundle is signed by key ${manifest.keyId}, which is not in RUNNER_TRUSTED_KEYS.`);
    let signature: Buffer;
    try { signature = Buffer.from(fs.readFileSync(path.join(root, SIGNATURE_FILE), 'utf8').trim(), 'base64'); } catch { return fail('The bundle has no manifest.sig.'); }
    if (!verify(null, manifestBytes, publicKeyOf(key), signature)) return fail('The signature of manifest.json is not valid.');
    signed = true;
  } else if (o.requireSignature) return fail('RUNNER_TRUSTED_KEYS is not set, so the runner cannot check who signed this bundle.');
  if (o.requireDeployment && !o.deployment) return fail('RUNNER_DEPLOYMENT is not set; serve needs the name of this deployment.');
  if (o.deployment && manifest.audience !== o.deployment) return fail(`The bundle is made for "${manifest.audience}", not for this deployment "${o.deployment}".`);
  return { ok: true, manifest, signed };
}

interface ReleaseFile { release: number; stateVersion: number }

export function checkRelease(stateDir: string, manifest: BundleManifest, allowDowngrade: boolean): string | null {
  let held: ReleaseFile | null = null;
  try { held = JSON.parse(fs.readFileSync(path.join(stateDir, 'release.json'), 'utf8')) as ReleaseFile; } catch { /* a new state folder */ }
  if (!held) return null;
  if (held.stateVersion > STATE_VERSION) return `The state folder was written by a newer runner (state version ${held.stateVersion}).`;
  if (manifest.release < held.release && !allowDowngrade) return `This bundle is release ${manifest.release}, but release ${held.release} was served here; start it with --allow-downgrade to go back.`;
  return null;
}

export function recordRelease(stateDir: string, manifest: BundleManifest): void {
  const file = path.join(stateDir, 'release.json');
  let high = 0;
  try { high = (JSON.parse(fs.readFileSync(file, 'utf8')) as ReleaseFile).release; } catch { /* first start */ }
  fs.writeFileSync(file, JSON.stringify({ release: Math.max(high, manifest.release), stateVersion: STATE_VERSION }));
}
