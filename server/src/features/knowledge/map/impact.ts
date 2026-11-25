import type { ImpactFile } from '../../../../../contracts/api.ts';
import type { Step } from './graph.ts';

// Breadth first along one direction, nearest first; a file is listed once, at its shortest depth.
export function reach(start: string, next: Map<string, Step[]>, depth: number, limit: number): { files: ImpactFile[]; truncated: boolean } {
  const seen = new Set([start]);
  const files: ImpactFile[] = [];
  let frontier = [start];
  for (let d = 1; d <= depth && frontier.length; d++) {
    const following: string[] = [];
    for (const file of frontier) {
      for (const step of next.get(file) ?? []) {
        if (seen.has(step.path)) continue;
        if (files.length === limit) return { files, truncated: true };
        seen.add(step.path);
        files.push({ path: step.path, depth: d, kind: step.kind });
        following.push(step.path);
      }
    }
    frontier = following;
  }
  return { files, truncated: false };
}

export const owns = (scopePath: string, file: string) => file === scopePath.replace(/\/+$/, '') || file.startsWith(`${scopePath.replace(/\/+$/, '')}/`);
