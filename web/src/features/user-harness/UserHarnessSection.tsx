import { AlertTriangle, CheckCircle2, CircleDashed } from 'lucide-react';
import { useState } from 'react';
import type { UserHarnessState, UserHarnessStatus } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import type { StateLook } from '../../shared/status.ts';
import { toast, toastError } from '../../shared/toast.tsx';
import { Bay, Button, Details, Notice, Pending, StateText, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const LOOK: Record<UserHarnessState, StateLook> = {
  on: { label: 'On', tone: 'ok', icon: CheckCircle2 },
  off: { label: 'Off', tone: 'neutral', icon: CircleDashed },
  drifted: { label: 'Needs repair', tone: 'warn', icon: AlertTriangle, hint: 'Part of it is missing, or someone edited it' },
};

type Mode = UserHarnessStatus['mode'];
const MODES: { mode: Mode; label: string; path: string; done: string }[] = [
  { mode: 'off', label: 'Off', path: 'disable', done: 'Removed from Claude Code' },
  { mode: 'projects', label: 'Non-code projects only', path: 'per-project', done: 'On in your non-code projects only' },
  { mode: 'user', label: 'Every chat', path: 'enable', done: 'Your projects are available from any Claude Code chat' },
];

export function UserHarnessSection() {
  const data = useResource<UserHarnessStatus>('/api/user-harness');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = async (to: Mode) => {
    const m = MODES.find((x) => x.mode === to)!;
    setBusy(true);
    setError(null);
    try {
      const next = await api<UserHarnessStatus>(`/api/user-harness/${m.path}`, { method: 'POST', body: {} });
      toast({ title: m.done, detail: next.note ?? undefined });
    } catch (e) {
      setError((e as Error).message);
      toastError('Could not change it', e);
    } finally {
      setBusy(false);
      await data.reload();
    }
  };

  const s = data.data;
  return (
    <Bay title="Claude Code everywhere" sub="Claude Code only for now; Codex is not covered yet.">
      {!s && <Pending error={data.error} failed="Could not read the state" onRetry={() => void data.reload()} label="Reading…" shape="rows" rows={1} />}
      {s && (
        <div className="space-y-3 px-4 py-3.5">
          <div className="space-y-1">
            <div className="text-item text-ink">Use my projects from Claude Code chats</div>
            <div role="radiogroup" aria-label="Where ERZA's tools are on" className="flex w-fit flex-wrap gap-1 rounded-full bg-sunk p-1 text-meta">
              {MODES.map((m) => (
                <button key={m.mode} type="button" role="radio" aria-checked={s.mode === m.mode} disabled={busy || (!s.cli.found && m.mode !== 'off')} onClick={() => void change(m.mode)}
                  className={cx('h-7 rounded-full px-3 font-medium transition-colors', s.mode === m.mode ? 'bg-bubble-hi text-ink' : 'text-muted hover:text-ink')}>
                  {m.label}
                </button>
              ))}
            </div>
            {s.mode === 'projects' && <p className="text-meta text-muted">On in {s.projects.filter((p) => p.on).map((p) => p.name).join(', ') || 'no project'}; off in software repositories, whose chats then carry no ERZA tool list.</p>}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
            <StateText look={LOOK[s.state]} />
            {s.state === 'drifted' && s.block !== 'unbalanced' && <Button size="md" busy={busy} onClick={() => void change('user')}>Repair</Button>}
            <span>Server <span className="bidi text-ink" dir="auto">{s.serverName}</span>: {s.server}</span>
            <span>Instructions block: {s.block}</span>
          </div>
          <p className="max-w-[70ch] text-meta text-muted">
            Every chat: adds ERZA&apos;s read-only tools (find a project, search a project&apos;s files, recent chats) to Claude Code for every folder, and a short marked instructions block to your Claude instructions file. Non-code projects only: the same tools in those folders only, through Claude Code&apos;s local scope, and no block. Off removes only what ERZA added. Outside ERZA the tools cannot change anything.
          </p>
          <Details className="border-0 pt-0">
            <p className="text-meta text-muted">Instructions file: <span className="bidi font-mono text-note" dir="auto">{s.claudeMdPath}</span></p>
          </Details>
          {!s.cli.found && (
            <Notice tone="warn" title="Claude Code CLI not found">
              Install Claude Code or set its path in Settings › Agents and models, then reload.
              <Details className="mt-2 border-0 pt-0">
                <p className="text-meta text-muted">Install command: <code>npm install -g @anthropic-ai/claude-code</code> · Setting: <code>ACC_CLAUDE_PATH</code>.</p>
              </Details>
            </Notice>
          )}
          {s.note && <Notice tone="warn" title="Check this">{s.note}</Notice>}
          {error && <p role="alert" className="bidi text-meta text-bad" dir="auto">{error}</p>}
        </div>
      )}
    </Bay>
  );
}
