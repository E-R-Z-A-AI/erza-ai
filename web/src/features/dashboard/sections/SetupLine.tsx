import { ArrowRight, CheckCircle2, CircleDashed, Shield, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Fragment } from 'react';
import type { DashboardResponse } from '../../../../../contracts/api.ts';
import { Bidi, Button, StateCell, Strip } from '../../../shared/ui.tsx';
import { LAYER_STATE, LAYER_TITLE } from '../look.ts';

// One line while the setup is in place; a layer that needs attention gets its row and its fix, one not set up a link.
export function SetupLine({ setup, scoped, onGo, except }: { setup: DashboardResponse; scoped: boolean; onGo: (view: string, projectId?: string | null) => void; except?: string | null }) {
  const attention = setup.layers.filter((l) => l.state === 'attention' && l.id !== except);
  const empty = setup.layers.filter((l) => l.state === 'empty');
  const ready = setup.layers.length - attention.length - empty.length;
  const chain = setup.chain;
  return (
    <section aria-label="Your agent setup" className="space-y-2">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
        <span className="inline-flex items-center gap-1.5">
          {ready === setup.layers.length ? <CheckCircle2 aria-hidden className="size-3.5 text-ok" /> : <CircleDashed aria-hidden className="size-3.5 text-faint" />}
          {ready === setup.layers.length ? `Setup: all ${setup.layers.length} layers in place` : `Setup: ${ready} of ${setup.layers.length} layers in place`}{scoped && ' (every project)'}
        </span>
        {empty.length > 0 && (
          <span>Not set up: {empty.map((l, i) => (
            <Fragment key={l.id}>{i > 0 && ', '}<button type="button" data-layer={l.id} className="inline-flex min-h-7 items-center text-live hover:underline" onClick={() => l.fix && onGo(l.fix.view, l.fix.projectId)} title={l.missing ?? undefined}>{LAYER_TITLE[l.id]}</button></Fragment>
          ))}</span>
        )}
        <span className="inline-flex items-center gap-1.5">
          {chain.anchored === 'empty' ? <Shield aria-hidden className="size-3.5 text-faint" /> : chain.ok ? <ShieldCheck aria-hidden className="size-3.5 text-ok" /> : <ShieldAlert aria-hidden className="size-3.5 text-bad" />}
          {chain.anchored === 'empty' ? 'Activity log empty' : chain.ok ? 'Activity log intact' : <span className="text-bad">{chain.problem ?? 'Activity log altered'}</span>}
        </span>
      </p>
      {attention.length > 0 && (
        <div className="divide-y divide-rule overflow-hidden surface rounded-panel shadow-card">
          {attention.map((l) => (
            <Strip key={l.id} label={LAYER_TITLE[l.id]} state={<StateCell look={LAYER_STATE[l.state]} size="sm" />}
              actions={l.fix ? <Button icon={ArrowRight} aria-label={`${l.fix.label}: ${LAYER_TITLE[l.id]}`} onClick={() => onGo(l.fix!.view, l.fix!.projectId)}>{l.fix.label}</Button> : undefined}>
              <div data-layer={l.id} className="min-w-0 flex-1 px-3 py-1 sm:grid sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-x-3">
                <h3 className="text-body font-semibold">{LAYER_TITLE[l.id]}</h3>
                <div className="min-w-0" title={l.missing ?? undefined}>
                  <Bidi as="p" className="text-body text-ink">{l.summary}</Bidi>
                  {l.missing && <Bidi as="p" className="line-clamp-1 text-meta text-muted">{l.missing}</Bidi>}
                </div>
              </div>
            </Strip>
          ))}
        </div>
      )}
    </section>
  );
}
