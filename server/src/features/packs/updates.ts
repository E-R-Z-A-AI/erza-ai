import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PackSkillChange, PackSource } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { disclose, parseSkillHead } from '../skills/index.ts';
import { checkByteCap, checkFileCap, checkoutOnly, fetchCommit, listFiles, skillPatterns } from './fetch.ts';
import { disclosureLimits } from './review.ts';

function hashes(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string, prefix: string) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), rel);
      else out.set(rel, createHash('sha256').update(fs.readFileSync(path.join(d, e.name))).digest('hex'));
    }
  };
  walk(dir, '');
  return out;
}

async function checkout(config: Config, source: PackSource, commit: string, dir: string): Promise<void> {
  await fetchCommit(config, source.repo, commit, dir);
  checkFileCap(config, source.repo, (await listFiles(config, dir)).length);
  await checkoutOnly(config, dir, skillPatterns(source));
  checkByteCap(config, source.repo, dir);
}

// What changed in each included skill between two commits, read from both checkouts in a staging folder that is removed after.
export async function compareCommits(config: Config, source: PackSource, latest: string): Promise<PackSkillChange[]> {
  const staging = path.join(path.resolve(config.packStagingDir), randomUUID());
  try {
    const [before, after] = [path.join(staging, 'before'), path.join(staging, 'after')];
    await checkout(config, source, source.commit, before);
    await checkout(config, source, latest, after);
    return source.skills.map(({ path: rel }): PackSkillChange => {
      const [a, b] = [path.join(before, rel), path.join(after, rel)];
      const name = fs.existsSync(path.join(b, 'SKILL.md')) ? parseSkillHead(fs.readFileSync(path.join(b, 'SKILL.md'), 'utf8').slice(0, config.skillHeadChars)).fields.name || path.basename(rel) : path.basename(rel);
      if (!fs.existsSync(path.join(b, 'SKILL.md'))) return { path: rel, name, status: 'removed', added: [], removed: [...hashes(a).keys()], changed: [], newScripts: [], newLinks: [] };
      const [old, now] = [hashes(a), hashes(b)];
      const added = [...now.keys()].filter((f) => !old.has(f));
      const removed = [...old.keys()].filter((f) => !now.has(f));
      const changed = [...now.keys()].filter((f) => old.has(f) && old.get(f) !== now.get(f));
      const [da, db] = [disclose(a, disclosureLimits(config)), disclose(b, disclosureLimits(config))];
      const known = new Set(da.scripts.map((s) => s.path));
      return {
        path: rel, name, status: added.length || removed.length || changed.length ? 'changed' : 'same', added, removed, changed,
        newScripts: db.scripts.map((s) => s.path).filter((p) => !known.has(p)), newLinks: db.urls.filter((u) => !da.urls.includes(u)),
      };
    });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
  }
}
