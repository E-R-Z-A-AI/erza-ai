import { CheckCircle2, CircleDashed, PauseCircle, Send } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../../shared/api.ts';
import { toast, toastError } from '../../shared/toast.tsx';
import { Bay, Button, INPUT, Notice, StateText } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

interface Status { telegram: { hasToken: boolean; paired: boolean; pairingUntil: number | null; paused: boolean; enabled: boolean; problem: string | null } }
interface Pairing { code: string; expiresAt: number; bot: string | null }

const PAIRED = { label: 'Paired', tone: 'ok', icon: CheckCircle2 } as const;
const PAUSED = { label: 'Paired, paused', tone: 'warn', icon: PauseCircle } as const;
const UNPAIRED = { label: 'Not paired', tone: 'neutral', icon: CircleDashed } as const;

// One Telegram area: pairing the owner chat, its status, and what that chat may do (rules: the settings rows).
export function TelegramApprovals({ rules, rulesSub }: { rules?: ReactNode[]; rulesSub?: string }) {
  const { data, reload } = useResource<Status>('/api/approval-channels');
  const [token, setToken] = useState('');
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const t = data?.telegram;

  useEffect(() => {
    if (!pairing || t?.paired) return;
    const timer = setInterval(() => { void reload(); }, 2000);
    return () => clearInterval(timer);
  }, [pairing, t?.paired, reload]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); await reload(); } catch (e) { toastError('Telegram', e); } finally { setBusy(false); }
  };
  const save = () => run(async () => { await api('/api/approval-channels/telegram/token', { method: 'PUT', body: { token } }); setToken(''); });
  const connect = () => run(async () => { setPairing(await api<Pairing>('/api/approval-channels/telegram/pair', { method: 'POST', body: {} })); });
  const resume = () => run(async () => { await api('/api/approval-channels/telegram/resume', { method: 'POST', body: {} }); toast({ title: 'Telegram is on again', detail: 'Open approvals are sent to the chat again.' }); });
  const leave = (all: boolean) => run(async () => { await api(`/api/approval-channels/telegram${all ? '' : '/pair'}`, { method: 'DELETE' }); setPairing(null); toast({ title: all ? 'Telegram disconnected' : 'Telegram unpaired', detail: 'Every approval button in the chat stopped working.' }); });

  return (
    <Bay title="Telegram" sub="Answer approvals from your phone with Approve and Reject buttons. Only the one Telegram account you pair can answer.">
      <div className="flex flex-col gap-3 px-4 py-3.5">
        {t && <p className="flex flex-wrap items-center gap-x-2 text-body"><span className="text-muted">Owner chat:</span><StateText look={t.paired ? (t.paused ? PAUSED : PAIRED) : UNPAIRED} /></p>}
        {t?.problem && <Notice tone="bad" title="Telegram is not working">{t.problem}</Notice>}
        {!t ? <p className="text-body text-muted">Loading…</p> : t.paired ? (
          <>
            {t.paused ? (
              <Notice tone="warn" title="Paused from Telegram">Someone sent /pause in the chat, so nothing is sent there and no button works. Turn it on again here when you are sure it was you.</Notice>
            ) : <p role="status" className="text-body">Approvals and news are sent to your Telegram chat{t.enabled ? '' : ', but sending to Telegram is switched off in the settings'}.</p>}
            <div className="flex flex-wrap gap-2">
              {t.paused && <Button tone="primary" busy={busy} onClick={() => void resume()}>Turn Telegram on again</Button>}
              <Button disabled={busy} onClick={() => void leave(false)}>Unpair this chat</Button>
              <Button tone="danger" disabled={busy} onClick={() => void leave(true)}>Disconnect and forget the bot</Button>
            </div>
          </>
        ) : !t.hasToken ? (
          <>
            <p className="text-body text-muted">Open a chat with BotFather in Telegram, send /newbot, then paste the token it gives you. It is kept in this computer's secret vault.</p>
            <label className="flex flex-col gap-1 text-label font-medium text-faint">Bot token
              <input className={INPUT} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456:ABC..." />
            </label>
            <div><Button tone="primary" icon={Send} busy={busy} disabled={!token.trim()} onClick={() => void save()}>Save the token</Button></div>
          </>
        ) : (
          <>
            {pairing && t.pairingUntil ? (
              <Notice tone="live" title="Send this to your bot in Telegram">
                Open {pairing.bot ? `@${pairing.bot}` : 'your bot'} and send <code className="font-mono font-semibold">/start {pairing.code}</code>. The code works once and expires in a few minutes.
              </Notice>
            ) : <p className="text-body text-muted">The bot token is saved. Connect your Telegram account to finish.</p>}
            <div className="flex flex-wrap gap-2">
              <Button tone="primary" icon={Send} busy={busy} onClick={() => void connect()}>Connect Telegram</Button>
              <Button tone="quiet" disabled={busy} onClick={() => void leave(true)}>Forget the bot token</Button>
            </div>
          </>
        )}
      </div>
      {rules && rules.length > 0 && (
        <div className="border-t border-rule">
          <h3 className="px-4 pt-3.5 text-item font-semibold text-ink">What the owner chat may do</h3>
          {rulesSub && <p className="px-4 pt-0.5 text-meta text-muted">{rulesSub}</p>}
          {rules}
        </div>
      )}
    </Bay>
  );
}
