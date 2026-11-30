import { Mic, Send, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AssistantConfirmResponse, AssistantRouteResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { focusNext, openSessionNext } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, INPUT, Notice, cx } from '../../shared/ui.tsx';
import { ConversationToggle, firstTime, formatShortcut, isNo, isYes, offerSpeakHint, onVoiceText, parseShortcut, speak, speakAnswers, SpeakControls, useErzaHold, useErzaState, VoiceInput } from '../voice/index.ts';
import { Citations } from './Citations.tsx';
import { handOffToChat } from './handOff.ts';
import { HeroComposer } from './HeroComposer.tsx';
import { NoModelLine } from './NoModelLine.tsx';
import { PersonalSources } from './PersonalSources.tsx';
import { BrowserOffHint } from '../browser/index.ts';
import { ProposalCard } from './ProposalCard.tsx';
import { Thread, type Turn } from './Thread.tsx';
import { WorkflowPicker } from './WorkflowPicker.tsx';
import { voiceSafe } from './voiceSafe.ts';

interface Props {
  projectId: string | null;
  onGo: (view: string, projectId?: string | null) => void;
  // Asked at once on mount, as when the palette hands over what was typed.
  initial?: string;
  onDone?: () => void;
  className?: string;
  // Takes what is said while the push-to-talk shortcut is held: asks it, or answers a pending proposal.
  voice?: boolean;
  // Ready requests under an empty box; one fills the box, for the person to read or change before asking.
  suggestions?: string[];
  // The one thing a screen leads with: the whole conversation column, `before` above the thread and the composer pinned under it.
  hero?: boolean;
  before?: ReactNode;
  // Hero only: ready requests as chips; one fills the composer and never sends, unless it acts directly (run).
  chips?: Chip[];
  chipsLabel?: string;
  placeholder?: string;
  // Hero only: nothing to come back to yet, so the question, the box and the examples lead the page, and `after` closes it.
  opening?: boolean;
  after?: ReactNode;
  dir?: 'ltr' | 'rtl';
  // An agent can take a request no chat model is set up to answer.
  canHandOff?: boolean;
  // Told every answer as it arrives, for the screen that shows her beside it.
  onAnswer?: (text: string) => void;
}
// run: a chip that acts directly (opens what it names) instead of filling the composer.
export interface Chip { label: string; fill: string; icon: LucideIcon; run?: () => void }


const NO_ARABIC_VOICE = 'No Arabic voice is installed, so this answer was not read aloud. Add one in Windows Settings > Time & language > Speech > Add voices.';
const NO_SPEECH = 'This browser cannot read answers aloud.';

// The assistant only proposes; nothing starts or opens until Confirm.
export function AskErza({ projectId, onGo, initial = '', onDone, className, voice = false, suggestions = [], hero = false, before, chips = [], chipsLabel = 'Things you can ask', placeholder = 'Ask ERZA anything…', opening = false, after, dir, canHandOff = false, onAnswer }: Props) {
  const [text, setText] = useState(initial);
  const [result, setResult] = useState<AssistantRouteResponse | null>(null);
  const [busy, setBusy] = useState<'ask' | 'confirm' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noModel, setNoModel] = useState(false);
  const [spokenNote, setSpokenNote] = useState<string | null>(null);
  const [byVoice, setByVoice] = useState(false);
  const [thread, setThread] = useState<Turn[]>([]);
  // The request just sent, shown at once; waiting until its reply arrives, kept without one when the reply is a proposal or a question.
  const [sent, setSent] = useState<{ text: string; waiting: boolean } | null>(null);
  const [workflowId, setWorkflowId] = useState('');
  const [conversation, setConversation] = useState<{ workflowId: string; runId: string } | null>(null);
  const replying = conversation && conversation.workflowId === workflowId ? conversation : null;
  const asked = useRef(false);
  const box = useRef<HTMLInputElement>(null);
  const heroBox = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState(false);
  const typingTimer = useRef(0);
  const lastQuestion = useRef('');
  const heard = useRef<(t: string) => Promise<void>>(async () => {});
  const erza = useErzaState();
  useErzaHold('thinking', busy === 'ask');
  useErzaHold('listening', typing);
  const typed = (value: string) => {
    setText(value);
    window.clearTimeout(typingTimer.current);
    setTyping(value.trim().length > 0);
    if (value.trim()) typingTimer.current = window.setTimeout(() => setTyping(false), settings.erzaTypingMs);
  };
  useEffect(() => () => window.clearTimeout(typingTimer.current), []);

  const say = async (words: string): Promise<void> => {
    const r = await speak(words);
    if (r === 'no-arabic-voice' && firstTime('no-arabic-voice')) setSpokenNote(NO_ARABIC_VOICE);
    else if (r === 'unsupported' && firstTime('no-speech')) setSpokenNote(NO_SPEECH);
  };

  const ask = async (q: string, opts: { voice?: boolean; project?: string | null } = {}): Promise<void> => {
    if (!q.trim() || busy === 'ask') return;
    let speech: Promise<void> = Promise.resolve();
    const spoken = opts.voice ?? false;
    lastQuestion.current = q;
    if (!spoken) offerSpeakHint();
    window.clearTimeout(typingTimer.current); setTyping(false);
    setBusy('ask'); setError(null); setNoModel(false); setResult(null); setSpokenNote(null); setByVoice(spoken);
    if (hero) { setSent({ text: q, waiting: true }); setText(''); }
    try {
      const r = await api<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: { text: q, ...(workflowId ? { workflowId } : {}), ...(replying ? { conversationId: replying.runId } : {}), projectId: opts.project === undefined ? projectId : opts.project, history: thread.map(({ asked: a, answered }) => ({ asked: a, answered })) } });
      setResult(r);
      setConversation(workflowId && r.workflow?.awaiting ? { workflowId, runId: r.workflow.runId } : null);
      if (r.answer) {
        const said = r.answer;
        setThread((t) => [...t, { asked: q, answered: said.text, sources: said.sources, projectId: r.project?.id ?? projectId, ...(said.personal ? { personal: said.personal } : {}), ...(r.workflow?.citations?.length ? { citations: r.workflow.citations } : {}) }]);
        setSent(null);
        onAnswer?.(said.text);
      } else setSent((s) => s && { ...s, waiting: false });
      if (r.answer && (spoken || speakAnswers())) speech = say(r.answer.text);
      else if (r.proposal && (spoken || speakAnswers())) speech = say(`${r.proposal.label}. ${voiceSafe(r.proposal) ? 'Say yes to confirm.' : 'Confirm it with a click.'}`);
    } catch (e) {
      const unset = (e as { status?: number }).status === 409;
      if (unset && canHandOff) {
        try { await handOffToChat(q, opts.project === undefined ? projectId : opts.project, onGo); setSent(null); onDone?.(); return; } catch (failed) { setError((failed as Error).message); }
      } else { setError((e as Error).message); setNoModel(unset); }
      if (hero) { setSent((s) => s && { ...s, waiting: false }); setText((t) => t || q); }
    } finally { setBusy(null); }
    await speech;
  };
  useEffect(() => { if (initial && !asked.current) { asked.current = true; void ask(initial); } });

  const decide = async (choice: 'confirm' | 'reject') => {
    if (!result?.proposalId) return;
    setBusy(choice); setError(null);
    try {
      if (choice === 'reject') { await api(`/api/assistant/proposals/${result.proposalId}/reject`, { method: 'POST' }); setResult(null); return; }
      const { outcome } = await api<AssistantConfirmResponse>(`/api/assistant/proposals/${result.proposalId}/confirm`, { method: 'POST' });
      setResult(null); setText('');
      if (outcome.kind === 'session') { openSessionNext(outcome.projectId, outcome.sessionId); onGo('sessions', outcome.projectId); } else {
        if (outcome.focus) focusNext(outcome.view, outcome.focus);
        onGo(outcome.view, outcome.projectId);
      }
      onDone?.();
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  const proposal = result?.proposal;
  const confirmableByVoice = !!proposal && voiceSafe(proposal) && busy === null;
  heard.current = async (said) => {
    setText(said);
    if (confirmableByVoice && isYes(said)) await decide('confirm');
    else if (confirmableByVoice && isNo(said)) await decide('reject');
    else await ask(said, { voice: true });
  };
  useEffect(() => (voice ? onVoiceText((t) => { void heard.current(t); }) : undefined), [voice]);

  const shortcut = parseShortcut(settings.voiceShortcut);
  const candidates = result?.choice?.candidates ?? [];
  const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  useEffect(() => {
    if (hero && (thread.length || proposal || candidates.length || sent)) scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: reduce() ? 'auto' : 'smooth' });
  }, [hero, thread.length, !!proposal, candidates.length, sent]);

  const picker = (
    <>
      <WorkflowPicker value={workflowId} onChange={setWorkflowId} />
      {replying && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-note text-muted">The workflow is waiting for your reply; your next message goes to it.
          <Button tone="quiet" onClick={() => setConversation(null)}>Start over</Button></p>
      )}
    </>
  );
  const notes = (
    <>
      {voice && erza === 'listening' && (
        <p role="status" className="flex items-center gap-2 text-note font-medium text-live"><Mic aria-hidden className="size-4" />Listening… let go of {shortcut ? formatShortcut(shortcut) : 'the key'} to send, Escape to cancel.</p>
      )}
      {!error && !hero && !canHandOff && <NoModelLine onGo={onGo} />}
      {busy === 'ask' && !hero && <p role="status" className="m-0 text-note text-muted">Thinking…</p>}
      {error && <Notice tone="bad" title="That did not work" action={noModel ? <Button onClick={() => { focusNext('models', 'services'); onGo('models'); }}>Open Models</Button> : undefined}>{error}</Notice>}
    </>
  );
  const follow = (
    <>
      {result?.workflow?.inbox && <Button tone="default" className="self-start" onClick={() => onGo('inbox')}>Open the Inbox</Button>}
      {candidates.length > 1 && (
        <div role="group" aria-label="Which project" className="flex flex-wrap items-center gap-2">
          <Bidi as="span" className="text-note text-muted">{result?.choice?.question ?? 'Which project?'}</Bidi>
          {candidates.map((c) => <Button key={c.id} tone="default" disabled={busy !== null} onClick={() => void ask(lastQuestion.current, { voice: byVoice, project: c.id })}><Bidi>{c.name}</Bidi></Button>)}
        </div>
      )}
      {spokenNote && <p role="status" className="m-0 text-meta text-faint">{spokenNote}</p>}
      {result?.proposal && <BrowserOffHint quiet text={`${lastQuestion.current} ${result.proposal.label}`} onGo={onGo} />}
      {result && <ProposalCard result={result} busy={busy} onDecide={(c) => void decide(c)}
        voiceHint={voice && byVoice && confirmableByVoice && shortcut ? `Hold ${formatShortcut(shortcut)} and say yes to confirm, or no to reject.` : null} />}
    </>
  );

  if (hero) {
    const leading = opening && !thread.length && !sent && !result;
    const chipRow = chips.length > 0 && !text && !result && !busy && (
      <ul aria-label={chipsLabel} className="m-0 mt-1 flex list-none flex-wrap gap-2 p-0">
        {chips.map(({ label, fill, icon: Icon, run }) => (
          <li key={label}>
            <button type="button" onClick={() => { if (run) run(); else { setText(fill); heroBox.current?.focus(); } }}
              className="inline-flex min-h-9 items-center gap-2 rounded-full bg-bubble px-3.5 py-2 text-meta text-muted transition-[background,color,transform] duration-150 hover:bg-bubble-hi hover:text-ink active:scale-95">
              <Icon aria-hidden className="size-[15px]" strokeWidth={1.7} /><Bidi>{label}</Bidi>
            </button>
          </li>
        ))}
      </ul>
    );
    // One tree for both layouts, so the box keeps its focus when the first message goes.
    return (
      <div className={cx('flex h-full min-h-0 flex-col', leading && 'overflow-y-auto', className)}>
        <div ref={scroller} className={cx('px-4 pb-4 sm:px-8', leading ? 'mt-auto shrink-0' : 'min-h-0 flex-1 overflow-y-auto')}>
          <div className={cx('flex max-w-[var(--home-col,720px)] flex-col gap-2.5', leading ? 'pt-10' : 'pt-4 min-[760px]:pt-11')}>
            {before}
            {!leading && after}
            {!leading && chipRow}
            <Thread turns={thread} sent={sent} onGo={onGo} onReset={() => { setThread([]); setResult(null); setSent(null); }} />
            {notes}
            {follow}
          </div>
        </div>
        <div className={cx('shrink-0 px-4 min-[760px]:px-8', leading ? 'mb-auto pb-8' : 'pb-3 min-[760px]:pb-5')}>
          <div className="flex max-w-[var(--home-col,720px)] flex-col gap-2">
            {picker}
            <HeroComposer value={text} onChange={typed} onDictated={setText} onSend={() => void ask(text)} busy={busy === 'ask'} boxRef={heroBox} onHeard={(said) => heard.current(said)} onGo={onGo}
              roomy={leading} placeholder={replying ? 'Reply to the workflow' : placeholder} />
            {leading && <div dir={dir}>{chipRow}</div>}
            {leading && <div className="flex flex-col gap-2.5">{after}</div>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={cx('space-y-3', className)}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
        <label className="min-w-0 flex-1">
          <span className="sr-only">Ask ERZA</span>
          <input ref={box} value={text} onChange={(e) => setText(e.target.value)} dir="auto" placeholder={replying ? 'Reply to the workflow' : 'Ask ERZA anything'} className={cx(INPUT, 'bidi')} />
        </label>
        <VoiceInput onText={setText} onGo={onGo} />
        <Button type="submit" tone="primary" icon={Send} busy={busy === 'ask'} disabled={!text.trim()}>Ask</Button>
      </form>
      {picker}
      {suggestions.length > 0 && !text && !result && !busy && (
        <ul aria-label="Things you can ask" className="flex flex-wrap gap-1.5">
          {suggestions.map((q) => (
            <li key={q}>
              <button type="button" onClick={() => { setText(q); box.current?.focus(); }}
                className="rounded-full bg-bubble-hi px-2.5 py-1 text-note text-muted transition-colors hover:bg-bubble-press hover:text-ink"><Bidi>{q}</Bidi></button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-3">
        <SpeakControls />
        <ConversationToggle onGo={onGo} ask={(said) => heard.current(said)} />
      </div>
      {notes}
      {result?.answer && (
        <div role="status" className="space-y-1.5 rounded-box bg-bubble p-3">
          <Bidi as="p" className="text-body whitespace-pre-wrap text-ink">{result.answer.text}</Bidi>
          {result.answer.personal && <PersonalSources answer={result.answer.personal} onGo={onGo} />}
          {result.workflow?.citations && <Citations citations={result.workflow.citations} />}
          {!result.answer.personal && (<p className="text-meta text-faint">
            {result.answer.sources.length ? <>From: <Bidi>{result.answer.sources.join(', ')}</Bidi></> : 'No saved source used.'}
            {result.shadow && ` Shadow mode: the decision (${result.decision.route}) was only logged.`}
          </p>)}
        </div>
      )}
      {follow}
    </div>
  );
}
