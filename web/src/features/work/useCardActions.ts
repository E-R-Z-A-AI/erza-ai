import { useState } from 'react';
import type { SessionResponse } from '../../../../contracts/api.ts';
import type { ReviewQueue } from '../../../../contracts/agile.ts';
import type { BoardCardRow, CardStartPlan, CardStatus } from '../../../../contracts/board.ts';
import { api, ApiError } from '../../shared/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { toast } from '../../shared/toast.tsx';
import { choiceFor, isAuto, type AgentChoice } from './agentChoices.ts';
import { boardApi } from './boardApi.ts';
import { isLimited, isWaiting, startCard, UncommittedChoice } from './startCard.ts';

type Go = (view: string, projectId?: string | null) => void;
export type ActionCard = Pick<BoardCardRow, 'id' | 'number' | 'kind' | 'status' | 'assignee' | 'sessionIds' | 'blockedReason'>;
interface Persona { id: string; name: string; next?: string | null }

// The things a person does to a card from its tile, row or panel; each ends by asking the board to reload.
export function useCardActions({ projectId, prefix, choices, picked, personas, ranAs, reload, onGo, onGone, onOpen, isolate, queue, gate = (go) => go() }: {
  projectId: string; prefix: string; isolate: boolean; choices: AgentChoice[]; picked: AgentChoice | null; personas: Persona[];
  ranAs: (card: ActionCard) => string | undefined; reload: () => Promise<unknown>; onGo: Go; onGone?: (id: string) => void; onOpen?: (id: string) => void; queue?: ReviewQueue | null; gate?: (go: () => void) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (key: string, run: () => Promise<unknown>) => {
    setBusy(key); setError(null);
    try { await run(); await reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const label = (c: ActionCard) => `${prefix}-${c.number}`;
  const view = (sessionId: string) => { openSessionNext(projectId, sessionId, true); onGo('sessions', projectId); };

  const [waiting, setWaiting] = useState<{ card: ActionCard; text: string; closed: boolean } | null>(null);
  const [uncommitted, setUncommitted] = useState<{ card: ActionCard; anyway: boolean; plan: CardStartPlan } | null>(null);
  const [limited, setLimited] = useState<{ card: ActionCard; text: string } | null>(null);
  const full = !!queue && queue.limit > 0 && queue.count >= queue.limit;
  const begin = (card: ActionCard, anyway: boolean, include?: boolean, planned?: CardStartPlan, override?: string) => {
    const agent = choiceFor(choices, picked, card.assignee);
    if (!agent) throw new Error('No agent is ready to start a chat. Agents lists what each needs.');
    return startCard({ projectId, cardId: card.id, label: label(card), agent, fallback: choices.find((c) => !isAuto(c)) ?? null, anyway, isolate, ...(include === undefined ? {} : { include }), ...(planned ? { planned } : {}), ...(override ? { override } : {}) }).then((sessionId) => ({ sessionId, agent }));
  };
  const startNow = (card: ActionCard, anyway = false, include?: boolean, planned?: CardStartPlan, override?: string) => act(card.id, async () => {
    setWaiting(null); setUncommitted(null); setLimited(null);
    try {
      const { sessionId, agent } = await begin(card, anyway, include, planned, override);
      toast({ title: `${label(card)} started with ${agent.short}`, go: { label: 'View chat', run: () => view(sessionId) } });
    } catch (e) {
      if (isLimited(e)) setLimited({ card, text: e.message });
      else if (isWaiting(e)) setWaiting({ card, text: e.message, closed: e.code === 'kit-closed' });
      else if (e instanceof UncommittedChoice) setUncommitted({ card, anyway, plan: e.plan });
      else throw e;
    }
  });

  const start = (card: ActionCard, anyway = false) => gate(() => void startNow(card, anyway));

  const nextOf = (card: ActionCard) => {
    const nextId = personas.find((p) => p.id === ranAs(card))?.next;
    return nextId ? personas.find((p) => p.id === nextId) ?? null : null;
  };

  const handOn = (card: ActionCard) => act(card.id, async () => {
    const next = nextOf(card);
    const from = card.sessionIds.at(-1);
    if (!next || !from) return;
    const r = await api<SessionResponse>(`/api/sessions/${from}/handoff`, { method: 'POST', body: { personaId: next.id } });
    await boardApi.attach(projectId, card.id, r.session.id);
    toast({ title: `${label(card)} handed to ${next.name}`, go: { label: 'View chat', run: () => view(r.session.id) } });
  });

  // A blocked card cannot be approved at all, so its reason and the way on are said where the button was pressed.
  const refused = async (card: ActionCard, e: ApiError) => {
    if (e.code === 'gate-blocked') { toast({ tone: 'bad', title: `${label(card)} cannot be approved`, detail: `${e.message.replace(/^This card cannot be approved: /, '')} Move it back to To do and start it again.` }); return; }
    const gate = await boardApi.gate(projectId, card.id).catch(() => null);
    const why = gate?.gate.reasons.map((r) => r.text).join(' ');
    toast({ tone: 'neutral', title: `${label(card)} needs a look before it is done`, detail: `${why || 'The review panel says why.'} Open the card to approve it anyway with a reason.` });
  };
  const openSession = (card: ActionCard) => { const id = card.sessionIds.at(-1); if (id) view(id); };
  const [closing, setClosing] = useState<{ card: ActionCard; text: string } | null>(null);
  const done = (card: ActionCard, confirmOpen = false) => act(card.id, async () => {
    setClosing(null);
    try { await boardApi.done(projectId, card.id, confirmOpen); } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === 'open-children') { setClosing({ card, text: e.message }); return; }
      if (e.code !== 'gate-blocked' && e.code !== 'needs-reason') throw e;
      await refused(card, e);
      onOpen?.(card.id);
    }
  });
  // A card in review goes through the gate; when the gate wants a look, the card opens beside it instead of failing.
  const approve = (card: ActionCard) => act(card.id, async () => {
    try { await boardApi.approve(projectId, card.id); } catch (e) {
      if (!(e instanceof ApiError) || (e.code !== 'gate-blocked' && e.code !== 'needs-reason')) throw e;
      await refused(card, e);
      onOpen?.(card.id);
    }
  });
  const moveTo = (card: ActionCard, status: CardStatus, beforeId?: string) => act(card.id, () => boardApi.move(projectId, card.id, status, beforeId));
  const [removing, setRemoving] = useState<{ card: ActionCard; text: string } | null>(null);
  const remove = (card: ActionCard, confirmDependents = false) => act(card.id, async () => {
    setRemoving(null);
    try { await boardApi.remove(projectId, card.id, confirmDependents); onGone?.(card.id); } catch (e) {
      if (e instanceof ApiError && e.code === 'has-dependents') { setRemoving({ card, text: e.message }); return; }
      throw e;
    }
  });

  return { busy, error, closing, removing, dismissRemoving: () => setRemoving(null), dismissClosing: () => setClosing(null), waiting, uncommitted, full, queue: queue ?? null, limited, dismissLimited: () => setLimited(null), askOverride: (card: ActionCard) => setLimited({ card, text: queue ? `Review queue full (${queue.count} of ${queue.limit}). Review something before starting more.` : 'Review queue full.' }), dismissWaiting: () => setWaiting(null), dismissUncommitted: () => setUncommitted(null), begin, gate, startAnyway: (card: ActionCard) => startNow(card, true), startNow, view, clearError: () => setError(null), start, handOn, nextOf, openSession, done, approve, moveTo, remove, act };
}

export type CardActions = ReturnType<typeof useCardActions>;
