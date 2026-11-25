import { Download, KeyRound, LogIn } from 'lucide-react';
import type { CheckState } from '../../../../contracts/api.ts';
import { CopyButton } from '../../shared/CopyButton.tsx';
import { Button, Notice, StateCell } from '../../shared/ui.tsx';
import { useNoAgentReady } from '../agents/index.ts';
import { RecheckLine } from './ComputerScreen.tsx';
import { allReady, type ScreenProps } from './screen.ts';
import { lookOfRow, rowWords, SetupRowView } from './SetupRowView.tsx';

// The agent programs the server listed, by what they report; this screen knows none of them by name.
export function AgentsScreen({ data, w, skipped, onSkip, onAsk, recheck, checking, watching, goTo, health }: ScreenProps) {
  const noneReady = useNoAgentReady(health);
  const main = data.agents.filter((r) => r.need !== 'optional');
  const more = data.agents.filter((r) => r.need === 'optional');
  const said: Record<CheckState, string> = { pass: w.agents.signedIn, warn: w.agents.notSignedIn, fail: w.agents.notFound, skip: w.agents.notFound };
  return (
    <div className="space-y-4">
      <p className="max-w-[60ch] text-body text-muted">{w.agents.sub}</p>
      {noneReady ? <Notice tone="warn" title={w.agents.noneReady} /> : allReady(main) && <Notice tone="ok" title={w.allReady} />}
      <RecheckLine w={w} at={data.checkedAt} checking={checking} recheck={recheck} />
      <ul aria-label={w.steps.agents} className="list-none divide-y divide-rule border-y border-rule p-0">
        {main.map((r) => {
          const name = rowWords(w, r).name;
          const download = r.download;
          return (
            <SetupRowView key={r.id} row={r} w={w} stateLabel={said[r.state]} installLabel={w.agents.installOwn} waiting={watching.includes(r.id)} skipped={skipped.includes(r.id)} onSkip={(on) => onSkip(r.id, on)} onAsk={onAsk}
              command={download ? `${download.package}@${download.version}` : r.signIn ?? undefined}
              extra={<>
                {download && <Button icon={Download} onClick={() => onAsk({ id: r.id, title: w.confirm.downloadTitle(name), command: [`${download.package}@${download.version}`, download.url, download.integrity, download.target].join('\n'), route: `/api/setup/download/${encodeURIComponent(r.id)}`, elevates: false, kind: 'download' })}>{w.agents.download}</Button>}
                {r.signIn && <Button icon={LogIn} onClick={() => onAsk({ id: r.id, title: w.confirm.signInTitle(name), command: r.signIn!, route: `/api/setup/sign-in/${encodeURIComponent(r.id)}`, elevates: false, kind: 'signIn' })}>{w.agents.signIn}</Button>}
                <Button tone="quiet" icon={KeyRound} onClick={() => goTo('keys')}>{w.agents.useKey}</Button>
              </>} />
          );
        })}
      </ul>
      {more.length > 0 && (
        <section aria-labelledby="setup-more-agents" className="space-y-2 pt-4">
          <h3 id="setup-more-agents" className="text-item font-semibold">{w.agents.more}</h3>
          <p className="text-note text-muted">{w.agents.moreNote}</p>
          <ul className="list-none divide-y divide-rule border-y border-rule p-0">
            {more.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3">
                <span dir="auto" className="min-w-0 flex-1 text-body font-medium">{r.label}</span>
                <StateCell size="sm" look={lookOfRow(r.state, r.off ? w.agents.off : w.state[r.state])} />
                {r.hint && <HintLine w={w} hint={r.hint} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// The server's hint is an English sentence around the command; only the command is shown and copied.
function HintLine({ w, hint }: { w: ScreenProps['w']; hint: string }) {
  const line = hint.match(/npm install -g [^\s,]+/)?.[0] ?? hint;
  return <span className="flex w-full min-w-0 items-center gap-1"><code dir="ltr" className="min-w-0 flex-1 truncate rounded-lg bg-sunk px-2 py-1 text-start font-mono text-meta text-muted" title={hint}>{line}</code><CopyButton text={line} say={w.copy} /></span>;
}
