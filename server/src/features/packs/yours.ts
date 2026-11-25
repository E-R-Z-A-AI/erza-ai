import type { PackDiscovery, PackItem, PackManifest, PackSkillRef, PackUpdateCheck } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { slug } from '../../shared/text.ts';
import { discoverRepo, gitProblem } from './discover.ts';
import { resolveRef } from './fetch.ts';
import type { PackService } from './packs.ts';
import { compareCommits } from './updates.ts';

const NAME_MAX = 80;

function nameOf(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name || name.length > NAME_MAX) throw new HttpError(`Give the pack a name of at most ${NAME_MAX} characters.`);
  return name;
}


function build(id: string, name: string, found: PackDiscovery, chosen: string[], ref: string): PackManifest {
  const skills: PackSkillRef[] = found.skills.filter((s) => chosen.includes(s.path)).map((s) => ({ path: s.path, license: s.license, tree: s.tree }));
  return {
    id, name, origin: 'yours', purpose: `Skills you picked from ${found.repo}.`,
    sources: [{ repo: found.repo, commit: found.commit, ref, licenseFile: found.licenseFile, skills }],
    license: [...new Set(skills.map((s) => s.license))].join(' AND '),
    attribution: `From ${found.repo}; ${found.licenseFile ? `licence text in ${found.licenseFile}, kept with the download` : 'the repository has no licence file'}.`,
    requirements: [], acceptance: [], review: { status: 'unreviewed' },
  };
}

// Packs a person makes from a repository link. Each is an ordinary pinned manifest, so fetch, review and register stay the shipped flow.
export class YourPacks {
  private readonly config: Config;
  private readonly packs: PackService;
  private readonly audit: Audit;
  private found: PackDiscovery | null = null;
  private readonly checked = new Map<string, { latest: string; removed: string[] }>();

  constructor(config: Config, packs: PackService, audit: Audit) {
    this.config = config;
    this.packs = packs;
    this.audit = audit;
  }

  async discover(url: unknown, ref: unknown): Promise<PackDiscovery> {
    if (typeof url !== 'string' || !url.trim()) throw new HttpError('Paste the https link of a repository.');
    try {
      this.found = await discoverRepo(this.config, url.trim(), typeof ref === 'string' ? ref.trim() : '');
    } catch (e) {
      this.note('repository look failed', `${url.trim()}: ${(e as Error).message}`, 'failed');
      throw e;
    }
    const f = this.found;
    this.note('repository looked at', `${f.repo} at ${f.commit.slice(0, 12)}: ${f.skills.length} skill(s), licence ${f.license}`, 'listed');
    return f;
  }

  create(body: Record<string, unknown>): PackItem {
    const name = nameOf(body.name);
    const found = this.matching(body.repo, body.commit);
    const base = `yours-${slug(name, 40) || 'pack'}`;
    let id = base;
    for (let n = 2; this.packs.isTaken(id); n++) id = `${base}-${n}`;
    this.packs.yours.put(build(id, name, found, this.chosen(found, body.skills), found.ref));
    this.note('pack made', `${name} from ${found.repo} at ${found.commit.slice(0, 12)}`, 'made');
    return this.packs.itemOf(id);
  }

  // A new set of skills goes back through fetch and review; a new name alone does not.
  edit(id: string, body: Record<string, unknown>): PackItem {
    const pack = this.own(id);
    const source = pack.sources[0];
    const name = body.name === undefined ? pack.name : nameOf(body.name);
    let next: PackManifest = { ...pack, name };
    if (body.skills !== undefined) {
      const found = this.matching(source.repo, source.commit);
      next = build(id, name, found, this.chosen(found, body.skills), source.ref ?? '');
      const same = next.sources[0].skills.map((s) => s.path).join() === source.skills.map((s) => s.path).join();
      if (!same) this.packs.remove(id);
    }
    if (body.scripts !== undefined) {
      const on = this.scriptsOn(next, body.scripts);
      const changed = next.sources[0].skills.some((s) => Boolean(s.scripts) !== on.includes(s.path));
      next = { ...next, sources: [{ ...next.sources[0], skills: next.sources[0].skills.map((s) => ({ ...s, scripts: on.includes(s.path) })) }] };
      if (changed) this.packs.remove(id);
    }
    this.packs.yours.put(next);
    this.note('pack changed', `${name}: ${next.sources[0].skills.length} skill(s)`, 'changed');
    return this.packs.itemOf(id);
  }

  delete(id: string): PackItem {
    const pack = this.own(id);
    const item = this.packs.remove(id);
    this.packs.yours.delete(id);
    this.checked.delete(id);
    this.note('pack deleted', pack.name, 'deleted');
    return item;
  }

  async check(id: string): Promise<PackUpdateCheck> {
    const pack = this.own(id);
    const source = pack.sources[0];
    try {
      const latest = await resolveRef(this.config, source.repo, source.ref ?? '');
      if (!latest) throw new HttpError(`${source.repo} no longer has ${source.ref ? `the branch or tag ${source.ref}` : 'a default branch'}.`, 404);
      if (latest === source.commit) {
        this.note('update checked', `${pack.name}: up to date at ${latest.slice(0, 12)}`, 'current');
        return { latest, newer: false, changes: [] };
      }
      const changes = await compareCommits(this.config, source, latest);
      this.checked.set(id, { latest, removed: changes.filter((c) => c.status === 'removed').map((c) => c.path) });
      this.note('update checked', `${pack.name}: ${latest.slice(0, 12)} is newer than ${source.commit.slice(0, 12)}`, 'newer');
      return { latest, newer: true, changes };
    } catch (e) {
      const problem = gitProblem(e, source.repo);
      this.note('update check failed', `${pack.name}: ${problem.message}`, 'failed');
      throw problem;
    }
  }

  // Only the commit whose changes were just shown can be pinned; skills it no longer has are left out.
  repin(id: string, commit: unknown): PackItem {
    const pack = this.own(id);
    const shown = this.checked.get(id);
    if (!shown || shown.latest !== commit) throw new HttpError('Check for a newer version again, then confirm what it shows.', 409);
    const source = pack.sources[0];
    const skills = source.skills.filter((s) => !shown.removed.includes(s.path)).map((s) => ({ path: s.path, license: s.license, scripts: s.scripts }));
    if (!skills.length) throw new HttpError('The newer version has none of the skills in this pack. Delete the pack instead.', 409);
    this.packs.yours.put({ ...pack, sources: [{ ...source, commit: shown.latest, skills }], license: [...new Set(skills.map((s) => s.license))].join(' AND ') });
    this.checked.delete(id);
    this.note('pack re-pinned', `${pack.name}: ${source.commit.slice(0, 12)} to ${shown.latest.slice(0, 12)}`, 're-pinned');
    return this.packs.itemOf(id);
  }

  private matching(repo: unknown, commit: unknown): PackDiscovery {
    const f = this.found;
    if (!f || f.repo !== repo || f.commit !== commit) throw new HttpError('Look at the repository again before saving.', 409);
    return f;
  }

  private chosen(found: PackDiscovery, raw: unknown): string[] {
    const known = new Set(found.skills.map((s) => s.path));
    if (!Array.isArray(raw) || raw.length === 0 || !raw.every((p) => typeof p === 'string' && known.has(p))) throw new HttpError('Pick at least one of the skills found in the repository.');
    const held = found.skills.find((s) => s.quarantined && raw.includes(s.path));
    if (held) throw new HttpError(`${held.path} is quarantined and cannot be added: ${held.quarantined}`, 409);
    return [...new Set(raw as string[])];
  }

  // Scripts are off in a new pack; turning one on goes back through download and review.
  private scriptsOn(pack: PackManifest, raw: unknown): string[] {
    const known = new Set(pack.sources[0].skills.map((s) => s.path));
    if (!Array.isArray(raw) || !raw.every((p) => typeof p === 'string' && known.has(p))) throw new HttpError('scripts must list skills of this pack.');
    return raw as string[];
  }

  private own(id: string): PackManifest {
    const pack = this.packs.yours.get(id);
    if (!pack) throw new HttpError(this.packs.isTaken(id) ? 'Packs that ship with ERZA cannot be changed here.' : 'No such pack.', this.packs.isTaken(id) ? 403 : 404);
    return pack;
  }

  private note(action: string, detail: string, outcome: string): void { this.audit({ actor: 'person', area: 'packs', action, detail, outcome }); }
}
