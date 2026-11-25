import { ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Bidi, Button, Dialog, Notice } from '../../shared/ui.tsx';
import { FIELD, lines } from './fields.tsx';
import { agentQuote, pathsIn, type PlainTask } from './plain.ts';
import { useTaskWrite, type TaskWrite } from './useTaskWrite.ts';

function PathList({ paths }: { paths: string[] }) {
  return <ul className="space-y-1">{paths.map((p) => <li key={p}><code dir="auto" className="bidi rounded-cell bg-sunk px-1.5 py-0.5 text-meta break-all">{p}</code></li>)}</ul>;
}

export function ConfirmProtected({ paths, busy, error, onConfirm, onClose }: { paths: string[] | null; busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog open={paths !== null} title="Let this task write protected paths?" onClose={onClose}
      actions={<><Button tone="quiet" onClick={onClose}>Cancel</Button><Button tone="safe" busy={busy} onClick={onConfirm}>Allow these paths</Button></>}>
      <p>These paths are protected: the project, ERZA or the kit marks them as places an agent should not change on its own. Saving lets this task write exactly:</p>
      {paths && <PathList paths={paths} />}
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
    </Dialog>
  );
}

export function ApproveButton({ projectId, task, onSaved }: { projectId: string; task: PlainTask; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const w = useTaskWrite(projectId, task.ref, onSaved);
  return (
    <>
      <Button icon={ShieldCheck} onClick={() => setOpen(true)}>Approve the protected change</Button>
      <ApproveChange open={open} task={task} w={w} onClose={() => setOpen(false)} />
    </>
  );
}

// The server applies what the owner accepts here; the agent never edits contract.json itself.
function ApproveChange({ open, task, w, onClose }: { open: boolean; task: PlainTask; w: TaskWrite; onClose: () => void }) {
  const [text, setText] = useState('');
  const [protectedNow, setProtectedNow] = useState<string[]>([]);
  useEffect(() => { if (open) setText([...new Set([...task.writes, ...pathsIn(task.reason ?? '')])].join('\n')); }, [open, task.writes, task.reason]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => { void w.protectedAmong(lines(text)).then(setProtectedNow); }, 300);
    return () => clearTimeout(t);
  }, [open, text]);
  const apply = async () => { if (await w.save('', 'PATCH', { writes: lines(text), confirmProtected: true })) onClose(); };
  return (
    <Dialog open={open} wide title="Approve the protected change" onClose={onClose}
      actions={<><Button tone="quiet" onClick={onClose}>Cancel</Button><Button tone="safe" busy={w.busy} onClick={() => void apply()}>Approve and apply</Button></>}>
      <p>The agent asked for more than its task allows. Edit the paths below to exactly what you accept; ERZA writes them into the task's contract.json, and the agent does not.</p>
      {task.reason && <pre dir="auto" className="bidi max-h-40 overflow-auto rounded-box bg-sunk p-2 text-note whitespace-pre-wrap text-ink" aria-label="What the agent wrote">{agentQuote(task.reason)}</pre>}
      <label className="block space-y-1"><span className="text-meta font-semibold text-muted">Allowed writes after approval, one path per line</span>
        <textarea aria-label="Allowed writes after approval" dir="ltr" rows={6} className={`${FIELD} font-mono`} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {protectedNow.length > 0 && <div><p className="text-meta font-semibold text-warn">Protected paths you are allowing</p><PathList paths={protectedNow} /></div>}
      {w.error && <Notice tone="bad" title="Not saved"><Bidi>{w.error}</Bidi></Notice>}
    </Dialog>
  );
}
