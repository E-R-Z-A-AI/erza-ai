import { useEffect, useRef, useState } from 'react';
import { settings } from '../../shared/settings.ts';
import { toast } from '../../shared/toast.tsx';
import { Button } from '../../shared/ui.tsx';
import { ErzaMessage } from '../assistant/index.ts';
import { ApprovalCard } from '../approvals/index.ts';
import { buildCards, keepAnswered, useInbox } from '../inbox/index.ts';
import { viewOf, type CardOption, type CardView } from './cardOptions.ts';
import { DecisionCard } from './DecisionCard.tsx';
import './decision.css';

type Go = (view: string, projectId?: string | null) => void;
interface Settled { text: string; n: number; ids: string[] }

const add = (set: ReadonlySet<string>, id: string) => new Set(set).add(id);
const without = (set: ReadonlySet<string>, id: string) => { const next = new Set(set); next.delete(id); return next; };

// The inbox as a few cards. A settled card becomes a short bubble in its place; Undo (the store holds the call back for it) brings the card back.
export function DecisionList({ onGo, onSay, onAttend }: { onGo: Go; onSay: (text: string) => void; onAttend: (title: string | null) => void }) {
  const { data, items, waiting } = useInbox();
  const [split, setSplit] = useState<ReadonlySet<string>>(new Set());
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const [settled, setSettled] = useState<Record<string, Settled>>({});
  const [all, setAll] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const slots = useRef<string[]>([]);

  const views = buildCards(items, split).map((c) => viewOf(c, onGo));
  const live = new Set(items.map((i) => i.id));
  const decided = Object.values(settled).reduce((n, s) => (s.ids.every((id) => !live.has(id)) ? n + s.n : n), 0);
  const caughtUp = !!data && views.length === 0 && decided > 0;
  useEffect(() => { if (caughtUp) onSay('All caught up. I will tell you when something needs you.'); }, [caughtUp, onSay]);
  if (!data) return null;

  for (const v of views) if (!slots.current.includes(v.id)) slots.current.push(v.id);
  const byId = new Map(views.map((v) => [v.id, v]));
  const ordered = [...slots.current.filter((id) => !later.has(id)), ...slots.current.filter((id) => later.has(id))];
  const rows: ({ view: CardView } | { bubble: Settled; id: string })[] = [];
  let shown = 0;
  let hidden = 0;
  for (const id of ordered) {
    const view = byId.get(id);
    if (view) {
      if (!all && shown >= settings.homeCardsShown) { hidden++; continue; }
      shown++;
      rows.push({ view });
    } else if (settled[id]) rows.push({ bubble: settled[id], id });
  }
  const lead = (focused && rows.some((r) => 'view' in r && r.view.id === focused) ? focused : rows.find((r): r is { view: CardView } => 'view' in r)?.view.id) ?? null;
  const total = decided + waiting;
  const aside = views.filter((v) => later.has(v.id)).reduce((n, v) => n + Math.max(1, v.count), 0);

  const choose = (view: CardView, option: CardOption) => {
    if (option.split) {
      setSplit((s) => add(s, view.id));
      toast({ title: `Split into ${view.count} cards`, undo: () => setSplit((s) => without(s, view.id)) });
      return;
    }
    option.run();
    if (!option.settles) return;
    setSettled((s) => ({ ...s, [view.id]: { text: `${option.label} · ${view.title}`, n: Math.max(1, view.count), ids: view.ids } }));
    const left = waiting - Math.max(1, view.count);
    if (left > 0) onSay(`Done. ${left} left.`);
  };
  const setAside = (view: CardView) => {
    setLater((s) => add(s, view.id));
    toast({ title: 'Set aside for later', detail: 'It stays in the Inbox and comes back when you reload.', undo: () => setLater((s) => without(s, view.id)) });
    onSay('Later, then.');
  };

  if (!rows.length && !caughtUp && !total) return null;
  return (
    <section aria-labelledby="home-needs-you" className="flex flex-col gap-2.5">
      <h2 id="home-needs-you" className="sr-only">Needs you</h2>
      {total > 0 && (
        <div className="dq-prog">
          <span>{decided} of {total} decided{aside > 0 && ` · ${aside} for later`}</span>
          <span className="dq-bar"><i style={{ width: `${(decided / total) * 100}%` }} /></span>
          {waiting > 0 && <Button tone="quiet" className="ms-auto" onClick={() => onGo('inbox')}>{waiting > shown ? `See all ${waiting} in the Inbox` : 'See all in the Inbox'}</Button>}
        </div>
      )}
      {rows.map((r) => ('view' in r
        ? r.view.approval
          ? <ApprovalCard key={r.view.id} card={r.view.approval.card} onOpenRun={r.view.open} onAnswered={() => { keepAnswered(r.view.approval!.item); onSay('Done.'); }} />
          : <DecisionCard key={r.view.id} view={r.view} lead={r.view.id === lead} onFocusCard={setFocused} onChoose={choose} onLater={setAside} onAttend={onAttend} onGo={onGo} />
        : <p key={r.id} className="msg-in m-0 max-w-[82%] self-end rounded-[16px_16px_4px_16px] bg-user px-[15px] py-[11px] text-body text-ink line-clamp-1"><span dir="auto">{r.bubble.text}</span></p>))}
      {hidden > 0 && <Button tone="quiet" className="-ms-2 self-start" onClick={() => setAll(true)}>{`Show ${hidden} more`}</Button>}
      {caughtUp && <ErzaMessage><p className="m-0">All caught up. I will tell you when something needs you.</p></ErzaMessage>}
    </section>
  );
}
