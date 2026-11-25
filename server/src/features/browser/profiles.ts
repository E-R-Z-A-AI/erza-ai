import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext } from 'playwright-core';
import type { BrowserProfileView } from '../../../../contracts/browser.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { KeyVault } from '../../shared/vault.ts';
import type { ProfileRow, SavedRows } from './saved-rows.ts';

export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;
export interface OpenedProfile { id: string; name: string; state: StorageState | null; authority: string[] }
export interface ProfileDeps { config: Config; rows: SavedRows; vault: KeyVault; audit: Audit; now?: () => Date }

const DAY_MS = 86_400_000;
const keyName = (id: string) => `browser-profile:${id}`;

// AES-256-GCM under a random key per profile; the key itself is sealed by the vault (DPAPI or the passphrase).
function seal(key: Buffer, plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

function unseal(key: Buffer, sealed: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
  decipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
}

export function checkedName(raw: unknown, max: number, what: string): string {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > max || /[\p{Cc}\p{Cf}]/u.test(name)) throw new HttpError(`Give the ${what} a name of 1 to ${max} characters.`);
  return name;
}

// Saved profiles: one sealed storage state per profile, held by one open browser at a time, never handed to an agent.
export class BrowserProfiles {
  private readonly held = new Map<string, string>();
  private readonly d: ProfileDeps;
  private readonly now: () => Date;

  constructor(deps: ProfileDeps) { this.d = deps; this.now = deps.now ?? (() => new Date()); }

  private file(id: string): string { return path.join(this.d.config.browserProfilesDir, `${id}.sealed`); }

  private expiry(from: Date): string { return new Date(from.getTime() + this.d.config.browserProfileIdleDays * DAY_MS).toISOString(); }

  view(r: ProfileRow): BrowserProfileView {
    return { id: r.id, projectId: r.projectId, name: r.name, authorityDomains: r.authority, bytes: r.bytes, inUse: this.held.has(r.id), createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, expiresAt: r.expiresAt };
  }

  async list(projectId: string): Promise<BrowserProfileView[]> { return (await this.d.rows.profiles(projectId)).map((r) => this.view(r)); }

  async byName(projectId: string, name: string): Promise<ProfileRow | null> { return (await this.d.rows.profiles(projectId)).find((r) => r.name === name) ?? null; }

  async create(projectId: string, rawName: unknown): Promise<BrowserProfileView> {
    const c = this.d.config;
    const name = checkedName(rawName, c.browserNameChars, 'profile');
    const mine = await this.d.rows.profiles(projectId);
    if (mine.some((r) => r.name === name)) throw new HttpError(`This project already has a profile named ${name}.`, 409);
    if (mine.length >= c.browserProfilesMax) throw new HttpError(`A project keeps at most ${c.browserProfilesMax} browser profiles (ACC_BROWSER_PROFILES_MAX). Delete one first.`, 409);
    if (!(await this.d.vault.available())) throw new HttpError('Saving a browser profile needs Windows data protection, or ACC_VAULT_PASSPHRASE elsewhere.', 503);
    const id = randomUUID();
    const at = this.now();
    await this.d.vault.put(keyName(id), randomBytes(32).toString('base64'));
    const row: ProfileRow = { id, projectId, name, authority: [], keyId: this.d.vault.keyId, bytes: 0, createdAt: at.toISOString(), lastUsedAt: at.toISOString(), expiresAt: this.expiry(at) };
    await this.d.rows.addProfile(row);
    this.d.audit({ actor: 'person', area: 'browser', action: 'browser profile created', projectId, detail: `${id} · ${name}`, outcome: 'created' });
    return this.view(row);
  }

  // Locks the profile to one browser before anything is read, so two browsers never share one sign-in.
  async take(id: string, projectId: string, browserId: string): Promise<OpenedProfile> {
    if (this.held.has(id)) throw new HttpError('Another browser is using this profile now. Close it first.', 409);
    this.held.set(id, browserId);
    try {
      const row = await this.d.rows.profile(id);
      if (!row || row.projectId !== projectId) throw new HttpError('There is no such browser profile in this project.', 404);
      const key = await this.d.vault.get(keyName(id));
      if (!key) throw new HttpError('This profile\'s key is gone from the vault, so it cannot be opened. Delete it and make a new one.', 409);
      const sealed = fs.existsSync(this.file(id)) ? fs.readFileSync(this.file(id)) : null;
      let state: StorageState | null = null;
      if (sealed) {
        try { state = JSON.parse(unseal(Buffer.from(key, 'base64'), sealed).toString('utf8')) as StorageState; } catch { throw new HttpError('This profile cannot be opened on this computer (its seal does not match). Delete it and make a new one.', 409); }
      }
      return { id, name: row.name, state, authority: row.authority };
    } catch (e) {
      this.held.delete(id);
      throw e;
    }
  }

  // Seals what the browser holds now; only the browser that took the profile may write it.
  async keep(id: string, browserId: string, state: StorageState, authority: string[]): Promise<boolean> {
    if (this.held.get(id) !== browserId) return false;
    const plain = Buffer.from(JSON.stringify(state), 'utf8');
    const row = await this.d.rows.profile(id);
    if (!row) return false;
    if (plain.length > this.d.config.browserProfileMaxBytes) {
      this.d.audit({ actor: 'app', area: 'browser', action: 'browser profile not saved', projectId: row.projectId, detail: `${id}: ${plain.length} bytes, over ACC_BROWSER_PROFILE_MAX_BYTES`, outcome: 'refused' });
      return false;
    }
    const key = await this.d.vault.get(keyName(id));
    if (!key) return false;
    const sealed = seal(Buffer.from(key, 'base64'), plain);
    plain.fill(0);
    fs.mkdirSync(this.d.config.browserProfilesDir, { recursive: true });
    const temp = `${this.file(id)}.${randomUUID()}.part`;
    fs.writeFileSync(temp, sealed, { mode: 0o600 });
    fs.renameSync(temp, this.file(id));
    const at = this.now();
    await this.d.rows.savedProfile(id, { authority, bytes: sealed.length, lastUsedAt: at.toISOString(), expiresAt: this.expiry(at) });
    return true;
  }

  release(id: string, browserId: string): void { if (this.held.get(id) === browserId) this.held.delete(id); }

  // The key goes first: without it the sealed file is noise even if a copy of it survives.
  async remove(id: string, projectId: string, by: 'person' | 'app' = 'person'): Promise<void> {
    const row = await this.d.rows.profile(id);
    if (!row || row.projectId !== projectId) throw new HttpError('There is no such browser profile in this project.', 404);
    if (this.held.has(id)) throw new HttpError('A browser is using this profile now. Close it first.', 409);
    this.d.vault.remove(keyName(id));
    fs.rmSync(this.file(id), { force: true });
    await this.d.rows.removeProfile(id);
    this.d.audit({ actor: by, area: 'browser', action: 'browser profile deleted', projectId, detail: `${id} · ${row.name}`, outcome: 'removed' });
  }

  async sweep(): Promise<number> {
    const now = this.now().toISOString();
    const old = (await this.d.rows.profiles()).filter((r) => r.expiresAt < now && !this.held.has(r.id));
    for (const r of old) await this.remove(r.id, r.projectId, 'app').catch(() => {});
    return old.length;
  }
}
