import fs from 'node:fs';
import path from 'node:path';
import type { PackFetchResponse, PackItem, PackManifest, SkillOrigin } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isWithin } from '../../shared/paths.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { fetchPinned, headOf } from './fetch.ts';
import { loadManifests, pinned, sourceFolder } from './manifests.ts';
import { reviewPack } from './review.ts';
import { UserPacks } from './user-packs.ts';

export interface SkillSources { registerSkillRoot: (path: string, label: string) => void; unregisterSkillRoot: (path: string) => void }
interface Registration { commits: string[]; roots: string[]; at: string }

const FILE = 'packs.json';
const commitsOf = (pack: PackManifest) => pack.sources.map((s) => s.commit);
const reviewKey = (repo: string, skillPath: string) => `${repo}#${skillPath}`;

// Fetching and registering are two steps with the person between them: nothing becomes a skill source unseen.
export class PackService {
  private readonly config: Config;
  private readonly store: Store;
  private readonly sources: SkillSources;
  private readonly audit: Audit;
  private readonly manifests: PackManifest[];
  readonly yours: UserPacks;
  private readonly busy = new Set<string>();
  private readonly errors = new Map<string, string>();

  constructor(config: Config, store: Store, sources: SkillSources, audit: Audit) {
    this.config = config;
    this.store = store;
    this.sources = sources;
    this.audit = audit;
    this.manifests = loadManifests(config.packManifestDir);
    this.yours = new UserPacks(store);
  }

  list(): PackItem[] { return this.all().map((m) => this.item(m)); }

  itemOf(id: string): PackItem { return this.item(this.pack(id)); }

  isTaken(id: string): boolean { return this.all().some((m) => m.id === id); }

  async fetch(id: string): Promise<PackFetchResponse> {
    const pack = this.pack(id);
    if (!pinned(pack)) throw new HttpError(`${pack.name} is not pinned to a commit yet, so it cannot be fetched.`, 409);
    if (this.busy.has(id)) throw new HttpError(`${pack.name} is already being fetched.`, 409);
    this.busy.add(id);
    this.errors.delete(id);
    try {
      this.unregister(id);
      const dir = this.dir(id);
      this.deleteFolder(dir);
      for (const source of pack.sources) await fetchPinned(this.config, source, path.join(dir, sourceFolder(source)));
      this.note('fetched', `${pack.name} at ${commitsOf(pack).map((c) => c.slice(0, 12)).join(', ')}`, 'fetched');
      const skills = reviewPack(this.config, pack, dir);
      this.busy.delete(id);
      return { pack: this.item(pack), skills };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.errors.set(id, message);
      try { this.deleteFolder(this.dir(id)); } catch { /* the error above is the one to show */ }
      this.note('fetch failed', `${pack.name}: ${message}`, 'failed');
      throw e instanceof HttpError ? e : new HttpError(message, 502);
    } finally { this.busy.delete(id); }
  }

  review(id: string): PackFetchResponse {
    const pack = this.pack(id);
    if (!fs.existsSync(this.dir(id))) throw new HttpError(`${pack.name} has not been fetched.`, 409);
    return { pack: this.item(pack), skills: reviewPack(this.config, pack, this.dir(id)) };
  }

  // seen: the fingerprints the person was shown; a folder that changed since then is not registered.
  async register(id: string, seen: Record<string, string>): Promise<PackItem> {
    const pack = this.pack(id);
    const dir = this.dir(id);
    if (this.busy.has(id)) throw new HttpError(`${pack.name} is still being fetched.`, 409);
    if (this.registrations()[id]) throw new HttpError(`${pack.name} is already registered.`, 409);
    if (!fs.existsSync(dir)) throw new HttpError(`Fetch ${pack.name} before registering it.`, 409);
    for (const source of pack.sources) {
      const head = await headOf(this.config, path.join(dir, sourceFolder(source))).catch(() => '');
      if (head !== source.commit) throw new HttpError(`${source.repo} is not at the pinned commit on disk. Fetch the pack again.`, 409);
    }
    const changed = reviewPack(this.config, pack, dir).filter((s) => seen[reviewKey(s.repo, s.path)] !== s.disclosure.fingerprint);
    if (changed.length) throw new HttpError(`What is on disk differs from what was shown (${changed.map((s) => s.name).join(', ')}). Review it again.`, 409);
    const roots = [...new Set(pack.sources.flatMap((source) => source.skills.map((s) => path.dirname(path.join(dir, sourceFolder(source), s.path)))))];
    const added: string[] = [];
    try {
      for (const root of roots) { this.sources.registerSkillRoot(root, pack.name); added.push(root); }
    } catch (e) {
      for (const root of added) this.sources.unregisterSkillRoot(root);
      throw e;
    }
    this.store.writeJson(FILE, { ...this.registrations(), [id]: { commits: commitsOf(pack), roots, at: new Date().toISOString() } satisfies Registration });
    this.note('registered', `${pack.name}: ${roots.length} skill folder(s)`, 'registered');
    return this.item(pack);
  }

  remove(id: string): PackItem {
    const pack = this.pack(id);
    if (this.busy.has(id)) throw new HttpError(`${pack.name} is still being fetched.`, 409);
    this.unregister(id);
    this.deleteFolder(this.dir(id));
    this.errors.delete(id);
    this.note('removed', pack.name, 'removed');
    return this.item(pack);
  }

  // The name of the registered pack a skill folder belongs to, if any.
  owner(dir: string): string | null {
    const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    const target = real(dir);
    const [id] = Object.entries(this.registrations()).find(([, reg]) => reg.roots.some((root) => real(root) === target)) ?? [];
    return id ? this.all().find((m) => m.id === id)?.name ?? id : null;
  }

  // Where a skill file came from, when it lies in a registered pack's download.
  originOf(file: string): SkillOrigin | null {
    const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    if (!isWithin(real(this.config.packsDir), real(file))) return null;
    const target = real(path.dirname(file));
    for (const id of Object.keys(this.registrations())) {
      const pack = this.all().find((m) => m.id === id);
      for (const source of pack?.sources ?? []) {
        const skill = source.skills.find((s) => real(path.join(this.dir(id), sourceFolder(source), s.path)) === target);
        if (pack && skill) return { pack: pack.name, repo: source.repo, commit: source.commit, license: skill.license, scripts: skill.scripts === true };
      }
    }
    return null;
  }

  private item(pack: PackManifest): PackItem {
    const reg = this.registrations()[pack.id];
    const current = reg && reg.commits.join() === commitsOf(pack).join();
    const state: PackItem['state'] = !pinned(pack) ? 'needs-pinning'
      : this.busy.has(pack.id) ? 'fetching'
      : reg ? (current ? 'registered' : 'outdated')
      : this.errors.has(pack.id) ? 'failed'
      : fs.existsSync(this.dir(pack.id)) ? 'fetched' : 'available';
    return { ...pack, state, error: this.errors.get(pack.id) ?? null, registeredAt: reg?.at ?? null, registeredCommits: reg?.commits ?? [] };
  }

  private unregister(id: string): void {
    const all = this.registrations();
    if (!all[id]) return;
    for (const root of all[id].roots) this.sources.unregisterSkillRoot(root);
    delete all[id];
    this.store.writeJson(FILE, all);
  }

  private registrations(): Record<string, Registration> { return this.store.readJsonOrAside<Record<string, Registration>>(FILE, {}, isRecord); }

  private all(): PackManifest[] { return [...this.manifests, ...this.yours.list()]; }

  private pack(id: string): PackManifest {
    const pack = this.all().find((m) => m.id === id);
    if (!pack) throw new HttpError('No such pack.', 404);
    return pack;
  }

  private dir(id: string): string { return path.join(path.resolve(this.config.packsDir), id); }

  // Deletes only a folder directly inside the packs folder, and never one that is really a link to elsewhere.
  private deleteFolder(dir: string): void {
    const root = path.resolve(this.config.packsDir);
    if (path.dirname(dir) !== root || !isWithin(root, dir) || dir === root) throw new HttpError('Refusing to delete a folder outside the packs folder.', 400);
    if (!fs.existsSync(dir)) return;
    if (fs.lstatSync(dir).isSymbolicLink() || !isWithin(fs.realpathSync.native(root), fs.realpathSync.native(dir))) throw new HttpError('Refusing to delete a pack folder that links outside the packs folder.', 400);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }

  private note(action: string, detail: string, outcome: string): void { this.audit({ actor: 'person', area: 'packs', action, detail, outcome }); }
}
