import type { ProjectListItem } from '../../../contracts/api.ts';
import { lineOf } from '../shared/projectLine.ts';
import { cx } from '../shared/ui.tsx';

export function ProjectTile({ project, className }: { project: ProjectListItem; className?: string }) {
  const line = lineOf(project.id);
  return (
    <span aria-hidden data-project-line className={cx('inline-flex shrink-0 items-center justify-center rounded-[6px] font-semibold uppercase', className)}
      style={{ background: line, color: `color-mix(in oklab, ${line} 15%, black)` }}>{[...project.name.trim()][0] ?? '?'}</span>
  );
}
