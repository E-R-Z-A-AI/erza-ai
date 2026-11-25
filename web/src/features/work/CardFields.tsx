import { useState } from 'react';
import { CARD_PRIORITIES, type BoardCard, type CardPriority } from '../../../../contracts/board.ts';
import { Bidi, Filter, INPUT, TEXTAREA, cx } from '../../shared/ui.tsx';
import { assigneeKey, assigneeOf } from './agentChoices.ts';
import { PRIORITY_LABEL } from './CardBadges.tsx';
import type { CardEdit } from './useCardEdit.ts';
import { workHref, type WorkLinks } from './nav/index.ts';

const LABEL = 'flex flex-col gap-1 text-label font-medium text-faint';
const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// The fields a person edits on the open card; each saves when it loses focus or changes.
export function CardFields({ card, edit, assignees, jobs = [], links }: { card: BoardCard; edit: CardEdit; assignees: { value: string; label: string }[]; jobs?: { value: string; label: string }[]; links?: WorkLinks }) {
  const job = links?.job(card);
  const round = links?.round(card);
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [labels, setLabels] = useState(card.labels.join(', '));
  const [branch, setBranch] = useState(card.links.branch ?? '');
  const [files, setFiles] = useState(card.links.files.join('\n'));
  const text = 'text-body font-normal text-ink';

  return (
    <div className="space-y-4">
      <label className={LABEL}>Title
        <input value={title} dir="auto" onChange={(e) => setTitle(e.target.value)} className={cx(INPUT, 'bidi')}
          onBlur={() => { const t = title.trim(); if (!t) setTitle(card.title); else if (t !== card.title) void edit.save({ title: t }); }} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Filter label="Priority" value={card.priority} all={null} onChange={(v) => void edit.save({ priority: v as CardPriority })} options={CARD_PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))} />
        {card.kind !== 'epic' && <Filter label="Assignee" value={assigneeKey(card.assignee)} all="Nobody" onChange={(v) => void edit.save({ assignee: assigneeOf(v) })} options={assignees} />}
      </div>
      {card.kind !== 'epic' && jobs.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Filter label="Part of" value={card.parentId ?? ''} all="No big job" onChange={(v) => void edit.save({ parentId: v || null })} options={jobs} />
          {round && links && <p className="flex flex-col gap-1 text-label font-medium text-faint">Round<a href={workHref(links.projectId, 'rounds', round.id)} className="flex h-9 items-center text-body font-normal text-ink hover:underline"><Bidi>{round.name}</Bidi></a></p>}
        </div>
      )}
      {job && links && <p className="text-note"><a href={workHref(links.projectId, 'jobs', job.id)} className="text-muted hover:text-ink hover:underline">Open the big job: <Bidi>{job.title}</Bidi></a></p>}
      <label className={LABEL}>Description
        <textarea value={description} dir="auto" rows={5} onChange={(e) => setDescription(e.target.value)} className={cx(TEXTAREA, text)}
          onBlur={() => { if (description !== card.description) void edit.save({ description }); }} />
      </label>
      <label className={LABEL}>Labels, separated by commas
        <input value={labels} dir="auto" onChange={(e) => setLabels(e.target.value)} className={cx(INPUT, 'bidi')}
          onBlur={() => { const next = [...new Set(labels.split(',').map((l) => l.trim()).filter(Boolean))]; if (next.join('\n') !== card.labels.join('\n')) void edit.save({ labels: next }); }} />
      </label>
      <label className={LABEL}>Branch
        <input value={branch} dir="auto" onChange={(e) => setBranch(e.target.value)} className={cx(INPUT, 'font-mono')}
          onBlur={() => { const b = branch.trim() || null; if (b !== card.links.branch) void edit.save({ links: { files: card.links.files, branch: b } }); }} />
      </label>
      <label className={LABEL}>Linked files, one path per line
        <textarea value={files} rows={3} onChange={(e) => setFiles(e.target.value)} className={cx(TEXTAREA, 'font-mono', text)}
          onBlur={() => { const next = lines(files); if (next.join('\n') !== card.links.files.join('\n')) void edit.save({ links: { files: next, branch: card.links.branch } }); }} />
      </label>
    </div>
  );
}
