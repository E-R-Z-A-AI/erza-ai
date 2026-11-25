import type { KnowledgeMapLevel, KnowledgeMapPart } from '../../../../../contracts/api.ts';
import { plural } from '../../../shared/format.ts';

export const relativeTo = (level: string, path: string) => (level === '.' || level.endsWith('/*') || !path.startsWith(`${level}/`) ? path : path.slice(level.length + 1));
export const partName = (level: string, part: KnowledgeMapPart) => (part.own && part.path === '.' ? 'Top-level files' : relativeTo(level, part.path));
export const partDetail = (part: KnowledgeMapPart) => (part.own
  ? `${plural(part.files, 'file')} of its own`
  : `${plural(part.files, 'file')}${part.folders ? ` · ${plural(part.folders, 'folder')}` : ''}`);
export const levelName = (path: string) => (path === '.' ? 'Whole project' : path === './*' ? 'Top-level files' : path.endsWith('/*') ? `${path.slice(0, -2)}, its own files` : path);

// Anything a link can end on, named for a person: a part here, a file here, or a part elsewhere in the project.
export function labelOf(level: KnowledgeMapLevel, key: string): string {
  const part = level.parts.find((p) => p.key === key);
  if (part) return partName(level.path, part);
  if (level.files.some((f) => f.path === key)) return relativeTo(level.path, key);
  return levelName(key);
}
