import path from 'node:path';
import type { EpicProposal } from '../../../../contracts/agile.ts';
import type { AgileConfig } from '../../shared/config/agile.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError } from '../../shared/http.ts';
import { readText, resolveInside } from '../../shared/paths.ts';

export interface SpecDeps { config: AgileConfig & Pick<BoardConfig, 'boardTitleChars' | 'boardCriterionChars'>; root: (projectId: string) => string; protects: (root: string, file: string) => boolean }

const ACCEPTANCE = /^#{2,3}\s.*acceptance/i;
const bullets = (text: string): string[] => {
  const found: string[] = [];
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^#{1,3}\s/.test(line)) { inside = ACCEPTANCE.test(line); continue; }
    const item = inside ? /^\s*[-*]\s+(.+)/.exec(line) : null;
    if (item) found.push(item[1].trim());
  }
  return found;
};

// A spec file is linked, never written: this reads its title and acceptance lines.
export class SpecFiles {
  private readonly d: SpecDeps;
  constructor(d: SpecDeps) { this.d = d; }

  private open(projectId: string, file: string): { root: string; abs: string } {
    const root = this.d.root(projectId);
    if (typeof file !== 'string' || path.extname(file).toLowerCase() !== '.md') throw new HttpError('A spec is a Markdown file inside the project.');
    const abs = resolveInside(root, file);
    if (this.d.protects(root, file)) throw new HttpError('That file is protected and cannot be linked as a spec.');
    return { root, abs };
  }

  check(projectId: string, file: string): void { this.open(projectId, file); }

  private text(projectId: string, file: string): string | null {
    const { root, abs } = this.open(projectId, file);
    return readText(root, abs, this.d.config.agileSpecBytes);
  }

  title(projectId: string, file: string): string | null {
    try { return /^#\s+(.+)$/m.exec(this.text(projectId, file) ?? '')?.[1].trim().slice(0, this.d.config.agileSpecTitleChars) ?? null; } catch { return null; }
  }

  propose(projectId: string, file: string): EpicProposal {
    const text = this.text(projectId, file);
    if (text === null) throw new HttpError('That spec file was not found in the project.', 404);
    const { boardTitleChars: titleMax, boardCriterionChars: criterionMax } = this.d.config;
    const title = this.title(projectId, file) ?? path.basename(file, '.md');
    return {
      epic: { title: title.slice(0, titleMax), kind: 'epic', links: { files: [], branch: null, spec: file } },
      cards: bullets(text).map((line) => ({ title: line.slice(0, titleMax), criteria: [line.slice(0, criterionMax)] })),
    };
  }
}
