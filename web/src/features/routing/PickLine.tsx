import type { Executor, RoutingDecision, RoutingSkip } from '../../../../contracts/api.ts';
import { Bidi } from '../../shared/ui.tsx';
import { AlwaysUse } from './AlwaysUse.tsx';

const usd = (n: number) => `$${n < 1 ? n.toFixed(2) : n.toFixed(n < 10 ? 2 : 0)}`;

function range(d: RoutingDecision): string | null {
  const e = d.estimate;
  if (e.usd === null) return null;
  return e.lowUsd !== null && e.highUsd !== null ? `${usd(e.lowUsd)} to ${usd(e.highUsd)}` : usd(e.usd);
}

// Dollars for a plan are what the same tokens would cost on an API key (spec D12), never a bill.
export function costText(d: RoutingDecision): string {
  const r = range(d);
  if (d.chosen?.payer === 'plan') return r ? `On your plan, no extra charge (about ${r} at API rates).` : 'On your plan, no extra charge.';
  if (d.chosen?.payer === 'local') return 'Runs on this computer, no charge.';
  return r ? `About ${r}.` : 'Cost unknown.';
}

export function shortCost(d: RoutingDecision): string {
  if (d.chosen?.payer === 'plan') return 'on your plan';
  if (d.chosen?.payer === 'local') return 'on this computer';
  return d.estimate.usd === null ? 'cost unknown' : `about ${usd(d.estimate.usd)}`;
}

function comparison(d: RoutingDecision): string | null {
  const { usd: mine, legacyUsd } = d.estimate;
  if (!d.legacy || d.chosen?.payer !== 'api') return null;
  const name = d.legacy.model ?? d.legacy.profileId;
  if (d.legacy.payer === 'plan') return `Your ${name} default runs on your plan; this one is billed to your API key.`;
  if (d.legacy.payer !== 'api' || !mine || !legacyUsd || legacyUsd / mine < 1.2) return null;
  return `Your ${name} default would cost about ${(legacyUsd / mine).toFixed(1)}x more for this.`;
}

const PAYS: Record<NonNullable<Executor['payer']>, string> = {
  plan: 'your plan, no extra charge', api: 'your API key, billed per use', local: 'nothing, it runs on this computer', program: "the program's own account",
};

const SKIP_HEAD: Record<string, string> = {
  unrated: 'No tier, so only when you pick it', 'below-floor': 'Below the floor', state: 'Not ready', budget: 'Over the budget left', consent: 'Not agreed to',
  'policy-model': "Not allowed by this project's policy", persona: 'Not allowed for this persona', mode: 'Missing this mode', 'weaker-runtime': 'Holds back less, unwatched',
  capability: 'Cannot do this work', kind: 'Not set for this kind', local: 'Local, not trusted here',
};
// These reasons differ per agent, so each is kept beside its name.
const PER_AGENT = new Set(['state', 'budget', 'consent', 'policy-model', 'persona', 'capability']);

export function skipLines(skipped: RoutingSkip[]): string[] {
  const by = new Map<string, RoutingSkip[]>();
  for (const s of skipped) if (s.code !== 'no-model') by.set(s.code, [...(by.get(s.code) ?? []), s]);
  return [...by].map(([code, list]) => `${SKIP_HEAD[code] ?? code}: ${list.map((s) => (PER_AGENT.has(code) ? `${s.label} (${s.reason})` : s.label)).join(', ')}.`);
}

export function readLine(d: RoutingDecision): string {
  const r = d.read;
  const risk = r.risk.length ? `; critical, it says ${r.risk.map((f) => `"${f.word}"`).join(', ')}` : r.critical ? '; critical' : '';
  return `Read: ${r.kind} work (${r.kindWhy}); size ${r.size} (${r.sizeWhy})${r.domain ? `; domain ${r.domain}` : ''}${risk}.`;
}

function Why({ d }: { d: RoutingDecision }) {
  const rules = d.factors.filter((f) => !['kind', 'size', 'order', 'payer'].includes(f.code));
  const payer = d.chosen?.payer;
  const paid = d.factors.find((f) => f.code === 'payer');
  return (
    <details className="block">
      <summary className="cursor-pointer text-muted hover:text-ink">Why</summary>
      <ul className="ms-4 list-disc break-words">
        <li>{readLine(d)}</li>
        {rules.map((f) => <li key={f.code}>{f.text}</li>)}
        {payer && <li>Pays: {PAYS[payer]}.{paid ? ` ${paid.text}` : ''}</li>}
        {skipLines(d.skipped).map((line) => <li key={line}><Bidi>{line}</Bidi></li>)}
      </ul>
    </details>
  );
}

export function PickLine({ decision: d, onConfirm, project }: { decision: RoutingDecision; onConfirm?: (() => void) | null; project?: { id: string; name: string } }) {
  if (!d.chosen) return <span className="text-warn">Auto found no agent for this: {d.reason}</span>;
  const compare = comparison(d);
  return (
    <>
      <span>
        Auto: <Bidi className="font-semibold text-ink">{d.label}</Bidi>
        {d.chosen.model && <> · <Bidi>{d.chosen.model}</Bidi></>}
        {d.effort && <> · {d.effort} effort</>}. {d.reason} {costText(d)}
      </span>
      {compare && <span className="block">{compare}</span>}
      <Why d={d} />
      {project && <AlwaysUse decision={d} project={project} />}
      {onConfirm && <button type="button" onClick={onConfirm} className="mt-1 rounded-full border border-rule bg-bubble px-3 py-1 text-ink hover:bg-bubble-hi">Use {d.tierLabel} for this ({shortCost(d)})</button>}
    </>
  );
}

export function ChoseLine({ hint, chose }: { hint: RoutingDecision; chose: string }) {
  if (!hint.picked || hint.picked.profileId === chose) return null;
  return <p role="status" className="basis-full px-1 text-meta text-muted">You chose <Bidi>{chose}</Bidi>. Auto would use <Bidi>{hint.label}</Bidi>{hint.picked.model ? <> · <Bidi>{hint.picked.model}</Bidi></> : null}. {costText(hint)}</p>;
}
