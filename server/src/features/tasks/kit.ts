import path from 'node:path';
import { KIT_REF, KIT_TASK_DONE, type KitTaskView } from '../../../../contracts/board.ts';
import { listField, sections, splitFrontmatter } from '../../shared/markdown.ts';
import { readText } from '../../shared/paths.ts';
import { contractFiles, readContractJson } from './contracts.ts';
import { blockedReason, sectionText } from './sections.ts';

export interface KitReadLimits { fileChars: number; tasksMax: number; criteriaMax: number; criterionChars: number; reasonChars: number }

const posix = (root: string, file: string) => path.relative(root, file).split(path.sep).join('/');

function acceptBullets(body: string, l: KitReadLimits): string[] {
  const text = sections(body).find((s) => s.heading.toLowerCase() === 'acceptance')?.text ?? '';
  return text.split(/\r?\n/).filter((x) => /^[-*]\s+\S/.test(x)).map((x) => x.replace(/^[-*]\s+/, '').trim().slice(0, l.criterionChars)).slice(0, l.criteriaMax);
}

function viewOf(root: string, file: string, l: KitReadLimits): KitTaskView | null {
  const text = readText(root, file, l.fileChars);
  if (text === null) return null;
  const { fields, body } = splitFrontmatter(text);
  const ref = `${fields.scope ?? ''}/${fields.id ?? ''}`;
  if (!KIT_REF.test(ref)) return null;
  const reportFile = path.join(path.dirname(file), 'REPORT.md');
  const report = readText(root, reportFile, l.fileChars);
  const reason = blockedReason(sections(body), report === null ? [] : sections(report), fields, l.reasonChars);
  const writes = readContractJson(root, path.join(path.dirname(file), 'contract.json'), l.fileChars)?.writes ?? listField(fields.writes);
  return { ref, title: fields.title ?? '', state: fields.state ?? 'unknown', owner: fields.owner ?? '', reason, contract: posix(root, file), report: report === null ? null : posix(root, reportFile), accept: acceptBullets(body, l),
    goal: sectionText(body, 'Goal'), outOfScope: sectionText(body, 'Out of scope'), writes, needs: needRefs(fields.scope ?? '', listField(fields.needs)), instructions: '' };
}

// Task refs only, as S-xxx/T-yyy; a bare id means the same scope, a file@hash entry is not a task.
export function needRefs(scope: string, needs: string[]): string[] {
  const refs = needs.map((n) => n.split(':')[0].trim()).filter((n) => !n.includes('@')).map((n) => (n.includes('/') ? n : `${scope}/${n}`)).filter((n) => KIT_REF.test(n));
  return [...new Set(refs)];
}

const inDone = (v: KitTaskView) => v.contract.split('/').includes(KIT_TASK_DONE);

// A scope moved to done/ keeps its tasks findable; the suggestions leave them out.
export function findKitTask(root: string, ref: string, l: KitReadLimits): KitTaskView | null {
  if (!KIT_REF.test(ref)) return null;
  for (const file of contractFiles(root, true).slice(0, l.tasksMax)) {
    const v = viewOf(root, file, l);
    if (v?.ref === ref) return v;
  }
  return null;
}

export function listKitTasks(root: string, l: KitReadLimits): KitTaskView[] {
  return contractFiles(root).slice(0, l.tasksMax).flatMap((file) => { const v = viewOf(root, file, l); return v && !inDone(v) ? [v] : []; });
}
