import { NotebookPen } from 'lucide-react';
import type { DashboardActivity, DashboardResponse } from '../../../../contracts/api.ts';
import { saveDraft } from '../../shared/draft.ts';
import { Button } from '../../shared/ui.tsx';
import { briefPrompt } from './brief.ts';

// Fills a project's Sessions composer with the brief; nothing is sent until the person sends it.
export function BriefAction({ setup, activity, projectId, scope, onGo }: { setup: DashboardResponse; activity: DashboardActivity; projectId: string | null; scope: string; onGo: (view: string, projectId?: string | null) => void }) {
  const target = projectId ?? setup.briefProjects[0]?.id;
  if (!target) return null;
  const prepare = () => { saveDraft(target, briefPrompt(setup, activity, scope)); onGo('sessions', target); };
  return <Button icon={NotebookPen} onClick={prepare} title="Writes a prompt from these figures into a chat box; you read it and send it yourself">Prepare a brief</Button>;
}
