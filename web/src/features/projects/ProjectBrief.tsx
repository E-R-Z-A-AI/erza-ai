import { ArrowRight, Check, Plus, Save, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { plural } from '../../shared/format.ts';
import { Bay, Bidi, Button, INPUT, Notice, PageHeader, TEXTAREA, When, cx } from '../../shared/ui.tsx';
import { ProjectWorkflows } from '../workflows/project-run/index.ts';
import { KitPanel, ProjectCardPanel } from '../overview/index.ts';

// The home of a general project: what it is for, what is still open, and where to go next. No git, no harness.
export function ProjectBrief({ project, onNavigate, onChanged }: { project: ProjectListItem; onNavigate: (view: string) => void; onChanged: () => Promise<void> }) {
  const [about, setAbout] = useState({ description: project.description, goals: project.goals });
  const [item, setItem] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dirty = about.description !== project.description || about.goals !== project.goals;
  const base = `/api/projects/${project.id}`;

  const act = async (label: string, run: () => Promise<unknown>) => {
    setBusy(label); setError(null);
    try { await run(); await onChanged(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  // Cleared at once, so typing the next item is never wiped by the answer to this one; restored if it is refused.
  const addItem = () => {
    const text = item;
    setItem('');
    return act('add', () => api(`${base}/items`, { method: 'POST', body: { text } }).catch((e: unknown) => { setItem((typed) => typed || text); throw e; }));
  };
  const open = project.items.filter((i) => !i.done);
  const done = project.items.filter((i) => i.done);

  return (
    <div className="space-y-6">
      <PageHeader title={<Bidi>{project.name}</Bidi>}
        sub={<span className="flex flex-wrap gap-x-4 gap-y-1"><span className="min-w-0 font-mono text-note break-all" title={project.path}><Bidi path>{project.path}</Bidi></span><span>general project</span><span>added <When at={project.addedAt} /></span></span>}
        actions={<Button tone="primary" icon={ArrowRight} onClick={() => onNavigate('sessions')}>New chat</Button>} />
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      <KitPanel projectId={project.id} layout="none" installed={null} git={false} onChanged={onChanged} onSessions={() => onNavigate('sessions')} offer />

      <section aria-label="About" className="space-y-3 surface rounded-panel p-4">
        <label className="block text-meta font-medium text-faint">What this project is about
          <textarea value={about.description} onChange={(e) => setAbout({ ...about, description: e.target.value })} rows={3} dir="auto" placeholder="A sentence or two an agent can read to understand the work." className={cx('mt-0.5', TEXTAREA)} />
        </label>
        <label className="block text-meta font-medium text-faint">Goals
          <textarea value={about.goals} onChange={(e) => setAbout({ ...about, goals: e.target.value })} rows={3} dir="auto" placeholder="What done looks like." className={cx('mt-0.5', TEXTAREA)} />
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-note text-muted">Every chat started in this project is given this text and the to-do list below as context.</p>
          <Button icon={Save} busy={busy === 'about'} disabled={!dirty} onClick={() => void act('about', () => api(base, { method: 'PATCH', body: about }))}>Save</Button>
        </div>
      </section>

      <Bay title="To do" count={open.length} empty="Nothing open. Add what still has to happen.">
        {open.map((i) => (
          <div key={i.id} className="flex items-start gap-2 bg-bubble px-2 py-1.5">
            <Button tone="quiet" icon={Check} aria-label={`Mark done: ${i.text}`} busy={busy === i.id} onClick={() => void act(i.id, () => api(`${base}/items/${i.id}`, { method: 'PATCH', body: { done: true } }))} />
            <Bidi className="min-w-0 flex-1 self-center text-item break-words">{i.text}</Bidi>
            <Button tone="quiet" icon={Trash2} aria-label={`Remove: ${i.text}`} onClick={() => void act(i.id, () => api(`${base}/items/${i.id}`, { method: 'DELETE' }))} />
          </div>
        ))}
      </Bay>
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (item.trim()) void addItem(); }}>
        <label className="min-w-0 flex-1"><span className="sr-only">New item</span>
          <input value={item} onChange={(e) => setItem(e.target.value)} placeholder="Add an item, for example: compare the three vendors" dir="auto" className={cx('bidi h-9', INPUT)} />
        </label>
        <Button type="submit" icon={Plus} disabled={!item.trim()}>Add item</Button>
      </form>

      {done.length > 0 && (
        <Bay title="Done" count={done.length}>
          {done.map((i) => (
            <div key={i.id} className="flex items-start gap-2 bg-raised px-2 py-1.5">
              <Button tone="quiet" aria-label={`Reopen: ${i.text}`} onClick={() => void act(i.id, () => api(`${base}/items/${i.id}`, { method: 'PATCH', body: { done: false } }))}>Reopen</Button>
              <Bidi className="min-w-0 flex-1 self-center text-item break-words text-muted line-through">{i.text}</Bidi>
              <Button tone="quiet" icon={Trash2} aria-label={`Remove: ${i.text}`} onClick={() => void act(i.id, () => api(`${base}/items/${i.id}`, { method: 'DELETE' }))} />
            </div>
          ))}
        </Bay>
      )}

      <ProjectWorkflows projectId={project.id} />
      <ProjectCardPanel projectId={project.id} />

      <section aria-label="Next" className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-rule pt-4 text-body text-muted">
        <span>{plural(project.enabledSkills.length, 'skill')} and {plural(project.enabledMcp.length, 'MCP connection')} enabled.</span>
        <button type="button" className="text-live hover:underline" onClick={() => onNavigate('skills')}>Choose skills</button>
        <button type="button" className="text-live hover:underline" onClick={() => onNavigate('mcp')}>Choose MCP connections</button>
        <button type="button" className="text-live hover:underline" onClick={() => onNavigate('artifacts')}>Open artifacts</button>
      </section>
    </div>
  );
}
