import path from 'node:path';
import { slug } from '../../shared/text.ts';

export const cwdIn = (repo: string, folder: string, projectPath: string): string => {
  const inside = path.relative(repo, path.resolve(projectPath));
  return inside && !inside.startsWith('..') && !path.isAbsolute(inside) ? path.join(folder, inside) : folder;
};

// A board card's own branch, and the parent card's branch it starts from.
export interface CardBranch { branch: string; from: string | null }

// A cut lands on a word boundary; one word longer than the cap is cut where the cap falls.
export function branchWords(text: string, limit: number): string {
  const all = slug(text, Infinity);
  if (all.length <= limit) return all;
  const cut = all.slice(0, limit);
  return all[limit] === '-' ? cut : cut.includes('-') ? cut.slice(0, cut.lastIndexOf('-')) : cut;
}
