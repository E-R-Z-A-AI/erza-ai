import { ArrowDownUp, Download } from 'lucide-react';
import { useState } from 'react';
import type { ExchangeFormat } from '../../../../../contracts/exchange.ts';
import { Button, Dialog, Tabs } from '../../../shared/ui.tsx';
import { exportPath } from './exchangeApi.ts';
import { ImportFlow } from './ImportFlow.tsx';

type Side = 'import' | 'export';

const save = (projectId: string, format: ExchangeFormat) => {
  const a = document.createElement('a');
  a.href = exportPath(projectId, format);
  a.download = '';
  a.click();
};

function ExportSide({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-3">
      <p className="text-note text-muted">Download the board as a file. It holds titles, descriptions, status, priority, labels, parents, blockers, criteria and estimates. Chats, files and secrets are never included, and comments only when this instance allows them. Cells that start like a spreadsheet formula are marked so a spreadsheet shows them as text.</p>
      <div className="flex flex-wrap gap-2">
        <Button icon={Download} onClick={() => save(projectId, 'csv')}>Download CSV</Button>
        <Button icon={Download} onClick={() => save(projectId, 'json')}>Download work file (JSON)</Button>
      </div>
    </div>
  );
}

// Move work in and out as plain files; the dialog keeps the board's own flows untouched.
export function ExchangePanel({ projectId, reload }: { projectId: string; reload: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side>('import');
  return (
    <>
      <Button icon={ArrowDownUp} onClick={() => setOpen(true)}>Import or export</Button>
      <Dialog open={open} wide title="Import or export work" onClose={() => setOpen(false)} actions={<Button tone="quiet" onClick={() => setOpen(false)}>Close</Button>}>
        <Tabs label="Import or export" value={side} onChange={setSide} tabs={[{ value: 'import', label: 'Import' }, { value: 'export', label: 'Export' }]} />
        {side === 'import' ? <ImportFlow projectId={projectId} made={reload} /> : <ExportSide projectId={projectId} />}
      </Dialog>
    </>
  );
}
