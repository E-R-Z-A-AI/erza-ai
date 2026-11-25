import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { KIT_EDITABLE_STATES } from '../../../../contracts/board.ts';
import { Button } from '../../shared/ui.tsx';
import type { PlainTask } from './plain.ts';
import { useTaskWrite } from './useTaskWrite.ts';
import { WriteResult } from './WriteResult.tsx';
import { FIELD, Labeled, lines } from './fields.tsx';
import { ConfirmProtected } from './ProtectedDialogs.tsx';

export function lockedWords(t: PlainTask): string {
  return `This task is ${t.state}, so its contract is locked. The kit only lets a task change before an agent claims it.`;
}

export function TaskEditor({ projectId, task, onSaved }: { projectId: string; task: PlainTask; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const w = useTaskWrite(projectId, task.ref, onSaved);
  const [pending, setPending] = useState<{ body: Record<string, unknown>; paths: string[] } | null>(null);
  const [form, setForm] = useState({ title: task.title, goal: task.goal, outOfScope: task.outOfScope, accept: task.accept.join('\n'), writes: task.writes.join('\n') });
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  if (!KIT_EDITABLE_STATES.includes(task.state)) return <p className="text-note text-muted">{lockedWords(task)}</p>;
  if (!open) return <div><Button icon={Pencil} onClick={() => setOpen(true)}>Edit task</Button><WriteResult w={w} what="Task" /></div>;
  const submit = async () => {
    const writes = lines(form.writes);
    const body = { title: form.title, goal: form.goal, outOfScope: form.outOfScope, accept: lines(form.accept), writes };
    const paths = writes.join('\n') === task.writes.join('\n') ? [] : await w.protectedAmong(writes);
    if (paths.length) { setPending({ body, paths }); return; }
    if (await w.save('', 'PATCH', body)) setOpen(false);
  };
  const confirm = async () => { if (pending && await w.save('', 'PATCH', { ...pending.body, confirmProtected: true })) { setPending(null); setOpen(false); } };
  return (
    <form aria-label="Edit task" className="space-y-3 rounded-box border border-rule p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Labeled label="Title"><input aria-label="Title" className={FIELD} dir="auto" value={form.title} onChange={(e) => set('title')(e.target.value)} /></Labeled>
      <Labeled label="Goal"><textarea aria-label="Goal" className={FIELD} rows={3} value={form.goal} onChange={(e) => set('goal')(e.target.value)} /></Labeled>
      <Labeled label="Out of scope"><textarea aria-label="Out of scope" className={FIELD} rows={2} value={form.outOfScope} onChange={(e) => set('outOfScope')(e.target.value)} /></Labeled>
      <Labeled label="Acceptance, one point per line"><textarea aria-label="Acceptance, one point per line" className={FIELD} rows={4} value={form.accept} onChange={(e) => set('accept')(e.target.value)} /></Labeled>
      <Labeled label="Allowed writes, one path per line"><textarea aria-label="Allowed writes, one path per line" className={`${FIELD} font-mono`} rows={3} dir="ltr" value={form.writes} onChange={(e) => set('writes')(e.target.value)} /></Labeled>
      <WriteResult w={pending ? { ...w, error: null } : w} what="Task" />
      <ConfirmProtected paths={pending?.paths ?? null} busy={w.busy} error={pending ? w.error : null} onConfirm={() => void confirm()} onClose={() => setPending(null)} />
      <div className="flex gap-2"><Button tone="primary" type="submit" busy={w.busy}>Save</Button><Button tone="quiet" onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}
