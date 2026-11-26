import { Details } from '../../../shared/ui.tsx';

export function RunsInProjectHelp({ open }: { open?: boolean }) {
  return (
    <Details label="How workflows and projects connect" {...(open !== undefined ? { open } : {})}>
      <dl className="space-y-2 text-note text-muted">
        <div><dt className="font-medium text-ink">What “Runs in project” means</dt><dd>The project a workflow's runs work in: its chats, files and knowledge come from that project.</dd></div>
        <div><dt className="font-medium text-ink">How many workflows</dt><dd>A project can use any number of workflows; each workflow runs in one project.</dd></div>
        <div><dt className="font-medium text-ink">With no project</dt><dd>A step that needs a project uses the project the run is started from. A run that starts by itself, such as a webhook, fails and asks you to choose one.</dd></div>
        <div><dt className="font-medium text-ink">Started from a card</dt><dd>A run started from a card or a project page uses that project, even if the workflow is set to another.</dd></div>
      </dl>
    </Details>
  );
}
