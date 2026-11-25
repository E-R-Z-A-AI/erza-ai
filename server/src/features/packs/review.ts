import fs from 'node:fs';
import path from 'node:path';
import type { PackManifest, PackSkillReview } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { disclose, parseSkillHead } from '../skills/index.ts';
import { sourceFolder } from './manifests.ts';

export const disclosureLimits = (config: Config) => ({ files: config.skillFileLimit, bytesPerFile: config.fileLimitChars, reported: config.skillDisclosureReported, depth: config.skillDisclosureDepth, scan: config });

// Read-only: what each included skill would bring, from its files on disk.
export function reviewPack(config: Config, pack: PackManifest, packDir: string): PackSkillReview[] {
  return pack.sources.flatMap((source) => source.skills.map((skill) => {
    const dir = path.join(packDir, sourceFolder(source), skill.path);
    const head = parseSkillHead(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').slice(0, config.skillHeadChars));
    return {
      repo: source.repo, path: skill.path, name: head.fields.name || path.basename(dir), description: head.fields.description ?? '',
      license: head.fields.license ?? null, declaredLicense: skill.license, allowedTools: head.fields['allowed-tools'] ?? null,
      disclosure: disclose(dir, disclosureLimits(config)),
    };
  }));
}
