import type { Artifact, ArtifactOriginKind } from '../../../../contracts/api.ts';
import { FILE_KINDS, type FileKindId, kindOf } from '../../shared/fileKind.ts';

export type GroupBy = 'origin' | 'folder' | 'kind' | 'none';
export interface ArtifactGroup { key: string; artifacts: Artifact[] }

const ORIGIN_ORDER: ArtifactOriginKind[] = ['agent', 'during-session', 'recent', 'unknown'];
const KIND_ORDER = Object.keys(FILE_KINDS) as FileKindId[];
// An origin this build does not know sorts last instead of first.
const rankIn = (order: string[], key: string) => { const i = order.indexOf(key); return i < 0 ? order.length : i; };

// The first two folders of a path name its group, so a deep tree still reads as a handful of areas; '' is the top folder.
export const folderOf = (path: string): string => path.split('/').slice(0, -1).slice(0, 2).join('/');
export const nameOf = (path: string): string => path.split('/').pop() ?? path;
export const dirOf = (path: string): string => path.split('/').slice(0, -1).join('/');

// Groups keep the list's own order inside them; folder groups come in the order their first file does.
export function groupArtifacts(list: Artifact[], by: GroupBy): ArtifactGroup[] {
  if (by === 'none') return [{ key: '', artifacts: list }];
  const groups = new Map<string, Artifact[]>();
  for (const a of list) {
    const key = by === 'origin' ? a.origin.kind : by === 'kind' ? kindOf(a.type).id : folderOf(a.path);
    const held = groups.get(key);
    if (held) held.push(a); else groups.set(key, [a]);
  }
  const keys = [...groups.keys()];
  if (by === 'origin') keys.sort((a, b) => rankIn(ORIGIN_ORDER, a) - rankIn(ORIGIN_ORDER, b));
  if (by === 'kind') keys.sort((a, b) => rankIn(KIND_ORDER, a) - rankIn(KIND_ORDER, b));
  return keys.map((key) => ({ key, artifacts: groups.get(key)! }));
}
