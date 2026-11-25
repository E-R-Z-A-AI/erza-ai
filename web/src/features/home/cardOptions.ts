import { INBOX_KIND_WORDS, type ApprovalCard, type InboxItem } from '../../../../contracts/api.ts';
import { grants, isArmed, itemsOf, openItem, settle, settleAll, type Card } from '../inbox/index.ts';
import { capped } from './cardCap.ts';

type Go = (view: string, projectId?: string | null) => void;

export interface CardOption { label: string; note: string; settles: boolean; split?: boolean; grants?: boolean; run: () => void }
export interface CardView {
  id: string; ids: string[]; tag: string; title: string; detail: string; count: number; options: CardOption[];
  members?: { projectId: string; projectName: string; detail: string }[];
  // Opens where the item lives, for Enter.
  open: () => void;
  // A workflow approval is answered on its own card, which holds the answer and the note.
  approval?: { card: ApprovalCard; item: InboxItem };
}


const noop = () => {};
const oneByOne = (items: number): CardOption => ({ label: 'One by one', note: `Shows each of the ${items} as its own card.`, settles: false, split: true, run: noop });

export function viewOf(card: Card, go: Go): CardView {
  const head = card.lines[0];
  const items = itemsOf(card);
  if (card.group) {
    const a = head.action!;
    return {
      id: card.id, ids: items.map((i) => i.id), tag: INBOX_KIND_WORDS.memory[1], title: `${items.length} things to remember`, detail: items.map((i) => i.title).join(' · '), count: items.length,
      options: [{ label: `${a.label} all ${items.length}`, note: `${a.done}, all ${items.length}.`, settles: true, run: () => settleAll(items, a.label) }, oneByOne(items.length)],
      open: () => go('inbox'),
    };
  }
  const group = head.repeats ?? [head];
  const many = group.length > 1;
  const open = () => openItem(head, go);
  const opening: CardOption = { label: head.open.label, note: head.detail, settles: false, run: open };
  const options: CardOption[] = [];
  if (head.action) {
    const a = head.action;
    options.push({ label: a.confirm && isArmed(group[0].id) ? `Confirm: ${a.label}` : a.label, note: a.done, settles: !a.confirm, grants: grants(a), run: () => (many ? settleAll(group, a.label) : settle(head, a)) });
  } else options.push({ ...opening, note: head.kind === 'approval' ? 'Open the chat to decide.' : head.detail });
  if (!many) for (const c of head.also ?? []) options.push({ label: c.label, note: c.done, settles: true, grants: grants(c), run: () => settle(head, c) });
  if (head.action && head.open.workflowId) options.push(opening);
  const tail: CardOption[] = [];
  if (head.dismiss) {
    const d = head.dismiss;
    tail.push({ label: d.label, note: d.done, settles: true, run: () => (many ? settleAll(group.map((g) => ({ ...g, action: g.dismiss })), d.label) : settle(head, d)) });
  }
  if (many) tail.push(oneByOne(group.length));
  return {
    id: card.id, ids: items.map((i) => i.id), tag: head.projectName ?? INBOX_KIND_WORDS[head.kind][0], title: head.title, detail: head.detail, count: group.length,
    options: capped(options, tail, opening), members: head.members, open,
    ...(head.approval && !many ? { approval: { card: head.approval, item: head } } : {}),
  };
}
