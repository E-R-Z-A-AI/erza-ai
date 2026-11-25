import fs from 'node:fs';
import path from 'node:path';
import type { RestoreChange } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { originResolver, type SessionActivity } from '../artifacts/index.ts';
import type { FileChange } from './changes.ts';

// Only a file tool's own report of writing the file, at the time the file changed, counts as the agent's; anything
// else, a deletion included, is the person's, because overwriting their work silently is the worse mistake.
export function attribute(root: string, since: string, changes: FileChange[], activity: SessionActivity[], config: Pick<Config, 'provenanceToleranceMs' | 'artifactRecentMs'>): RestoreChange[] {
  const after = activity.filter((s) => Date.parse(s.to) >= Date.parse(since) - config.provenanceToleranceMs);
  const origin = originResolver(root, after, config.provenanceToleranceMs, config.artifactRecentMs);
  return changes.map((c): RestoreChange => {
    if (c.kind === 'deleted') return { ...c, by: null, note: 'Deleted since; ERZA cannot tell who deleted it, so it counts as yours.' };
    let modifiedAt: string;
    try { modifiedAt = fs.lstatSync(path.join(root, c.path)).mtime.toISOString(); } catch { return { ...c, by: null, note: 'Could not be read; it counts as yours.' }; }
    const o = origin({ path: c.path, modifiedAt });
    if (o.kind === 'agent' && o.session) return { ...c, by: { sessionId: o.session.id, title: o.session.title }, note: `Written by ${o.session.title}${o.tool ? ` with ${o.tool}` : ''}.` };
    if (o.kind === 'during-session' && o.session) return { ...c, by: null, note: `Changed while ${o.session.title} ran, but not by a file tool it reported; ERZA cannot tell who changed it, so it counts as yours.` };
    return { ...c, by: null, note: 'Changed outside any session: your own change.' };
  });
}
