import { BookOpen, FilePlus2, Lightbulb, Scale, X } from 'lucide-react';
import { useState } from 'react';
import type { FileResponse, KitRecord, MemoryEntry, MemoryKitResponse, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Markdown } from '../../shared/Markdown.tsx';
import { Bidi, Button, Details, INPUT, Notice, Panel, ProjectMark, TEXTAREA, cx } from '../../shared/ui.tsx';

function Records({ title, icon: Icon, records, open, onOpen }: { title: string; icon: typeof Scale; records: KitRecord[]; open: string | null; onOpen: (path: string) => void }) {
  return (
    <section className="space-y-1.5">
      <h3 className="flex items-center gap-1.5 text-caption font-semibold text-muted"><Icon aria-hidden className="size-3.5" />{title}<span className="font-normal text-faint">{records.length}</span></h3>
      {records.length === 0 ? <p className="text-meta text-faint">None written yet.</p> : (
        <ul className="space-y-0.5">
          {records.map((r) => (
            <li key={r.path}>
              <button type="button" aria-expanded={open === r.path} onClick={() => onOpen(r.path)}
                className={cx('flex w-full items-baseline gap-2 rounded-box px-2 py-1 text-start transition-colors hover:bg-raised', open === r.path && 'bg-live-soft')}>
                <Bidi className="min-w-0 flex-1 text-body text-ink">{r.title}</Bidi>
                {r.date && <span className="shrink-0 text-meta text-faint tabular-nums">{r.date}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The project's own Agent Harness Kit records, read-only, beside ERZA memory.
export function KitPanel({ project, kit, error, onGo }: { project: ProjectListItem; kit: MemoryKitResponse | null; error: string | null; onGo: (view: string, projectId?: string | null) => void }) {
  const [file, setFile] = useState<FileResponse | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const open = async (path: string) => {
    if (file?.path === path) { setFile(null); return; }
    setFileError(null);
    try { setFile(await api<FileResponse>(`/api/projects/${project.id}/file?path=${encodeURIComponent(path)}`)); } catch (e) { setFileError((e as Error).message); }
  };
  return (
    <Panel label="Project kit" title="Project kit"
      action={kit?.installed && <Button tone="quiet" icon={BookOpen} onClick={() => onGo('knowledge', project.id)}>Knowledge</Button>}>
      <div className="space-y-4 p-4">
        <ProjectMark id={project.id} name={<Bidi>{project.name}</Bidi>} className="max-w-full text-body font-medium" />
        {error && <Notice tone="bad" title="The kit did not load">{error}</Notice>}
        {kit && !kit.installed && (
          <p className="text-body text-muted">
            This project has no Agent Harness Kit, so it keeps no decision or lesson records of its own.
            Install the kit from the project overview, then decisions remembered here can be saved into it.
          </p>
        )}
        {kit?.installed && (
          <>
            <p className="text-body text-muted">Decisions and lessons this project has written down. Its chats read them from the kit itself, not from memory.</p>
            <Records title="Decisions" icon={Scale} records={kit.decisions} open={file?.path ?? null} onOpen={(p) => void open(p)} />
            <Records title="Lessons" icon={Lightbulb} records={kit.lessons} open={file?.path ?? null} onOpen={(p) => void open(p)} />
          </>
        )}
        {fileError && <Notice tone="bad" title="Could not open the file">{fileError}</Notice>}
        {file && (
          <article className="relative space-y-2 rounded-box border border-rule bg-sunk p-3">
            <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono text-meta text-faint">{file.path}</span><Button tone="quiet" icon={X} aria-label="Close file" onClick={() => setFile(null)} className="h-7 px-2" /></div>
            <Markdown text={file.text} className="max-h-96 overflow-auto text-body" />
          </article>
        )}
      </div>
    </Panel>
  );
}

// Writing into the project is the person's call: the form names the folder it writes before the button does it.
export function SaveToKit({ entry, project, onDone, onCancel }: { entry: MemoryEntry; project: ProjectListItem; onDone: (written: { path: string; kit: MemoryKitResponse }) => void; onCancel: () => void }) {
  const [form, setForm] = useState({ ruling: entry.text, why: entry.why ?? '', alternative: entry.alternative ?? '', reopen: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const write = async () => {
    setBusy(true); setError(null);
    try { onDone(await api<{ path: string; kit: MemoryKitResponse }>(`/api/memory/kit/${project.id}/decisions`, { method: 'POST', body: { ...form, entryId: entry.id } })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const id = `kit-${entry.id}`;
  return (
    <form aria-label="Save this decision into the project's kit" className="space-y-3 rounded-box border border-rule bg-sunk p-3"
      onSubmit={(e) => { e.preventDefault(); void write(); }} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      {error && <Notice tone="bad" title="Not written">{error}</Notice>}
      <label className="block text-meta font-medium text-faint" htmlFor={`${id}-ruling`}>The ruling</label>
      <input id={`${id}-ruling`} autoFocus value={form.ruling} onChange={set('ruling')} dir="auto" className={cx('bidi -mt-2', INPUT)} />
      <label className="block text-meta font-medium text-faint" htmlFor={`${id}-why`}>Why</label>
      <textarea id={`${id}-why`} value={form.why} onChange={set('why')} rows={2} dir="auto" className={cx('-mt-2', TEXTAREA)} />
      <label className="block text-meta font-medium text-faint" htmlFor={`${id}-alt`}>The alternative, and why it was not taken <span className="font-normal">(optional)</span></label>
      <input id={`${id}-alt`} value={form.alternative} onChange={set('alternative')} dir="auto" className={cx('bidi -mt-2', INPUT)} />
      <label className="block text-meta font-medium text-faint" htmlFor={`${id}-reopen`}>What would change this</label>
      <textarea id={`${id}-reopen`} value={form.reopen} onChange={set('reopen')} rows={2} dir="auto" placeholder="The condition that reopens the decision; the kit requires it." className={cx('-mt-2', TEXTAREA)} />
      <p className="text-meta text-muted">Writes a new decision record into <Bidi>{project.name}</Bidi>'s harness and lists it in its index. Nothing existing is overwritten.</p>
      <Details className="border-0 pt-0">
        <p className="text-meta text-muted">Folder: <code>.agents/decisions/</code> (and its <code>README.md</code>).</p>
      </Details>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" tone="primary" icon={FilePlus2} busy={busy} disabled={!form.ruling.trim() || !form.why.trim() || !form.reopen.trim()}>Write the decision file</Button>
        <Button tone="quiet" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
