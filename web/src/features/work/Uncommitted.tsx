import { Button, Dialog } from '../../shared/ui.tsx';

export function Uncommitted({ count, onChoose, onCancel }: { count: number; onChoose: (include: boolean) => void; onCancel: () => void }) {
  const one = count === 1;
  return (
    <Dialog open title="Some of your work is not committed" onClose={onCancel}
      actions={<><Button tone="quiet" onClick={onCancel}>Cancel</Button><Button onClick={() => onChoose(false)}>Start without them</Button><Button tone="primary" onClick={() => onChoose(true)}>Include my uncommitted changes</Button></>}>
      <p>{count} {one ? 'change' : 'changes'} in your project folder {one ? 'is' : 'are'} not committed; the agent's copy will not have {one ? 'it' : 'them'} unless you include {one ? 'it' : 'them'}. Files like .env stay behind either way.</p>
    </Dialog>
  );
}
