import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { PageHeader } from '../../../shared/ui.tsx';
import { WorkNav } from './WorkNav.tsx';
import type { WorkRoute } from './routes.ts';

export function WorkPage({ projectId, page, title, sub, action, back, nav = true, children }: {
  projectId: string; page: WorkRoute['page']; title: ReactNode; sub?: ReactNode; action?: ReactNode; back?: { href: string; label: string }; nav?: boolean; children: ReactNode;
}) {
  return (
    <div className="space-y-6">
      {nav && <WorkNav projectId={projectId} current={page} />}
      {back && <a href={back.href} className="inline-flex items-center gap-1.5 text-note text-muted hover:text-ink"><ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />{back.label}</a>}
      <PageHeader title={title} sub={sub} actions={action} />
      {children}
    </div>
  );
}
