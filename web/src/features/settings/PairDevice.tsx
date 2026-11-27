import { Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../shared/api.ts';
import { toastError } from '../../shared/toast.tsx';
import { Button, Details } from '../../shared/ui.tsx';

interface Pairing { url: string; expiresInSeconds: number }

export function PairDevice() {
  const [link, setLink] = useState<{ url: string; until: number } | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!link) return;
    const tick = () => { const s = Math.max(0, Math.ceil((link.until - Date.now()) / 1000)); setLeft(s); if (s === 0) setLink(null); };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [link]);

  const make = async () => {
    setBusy(true);
    try {
      const r = await api<Pairing>('/api/pairing/device', { method: 'POST', body: {} });
      setLink({ url: r.url, until: Date.now() + r.expiresInSeconds * 1000 });
    } catch (e) { toastError('Could not make a pairing link', e); } finally { setBusy(false); }
  };

  const signOutAll = async () => {
    setBusy(true);
    try {
      await api('/api/pairing/revoke-all', { method: 'POST', body: {} });
      setLink(null);
      window.location.reload();
    } catch (e) { toastError('Could not sign out the paired devices', e); } finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col gap-2 border-t border-rule px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1 text-body">Pair a device: open a one-time link on your phone to sign it in over Tailscale (requires remote access to be enabled). Signing out ends every paired browser, this one included; run erza open to pair this computer again.</span>
        <Button icon={Smartphone} busy={busy} onClick={() => void make()}>Pair a device</Button>
        <Button tone="danger" busy={busy} onClick={() => void signOutAll()}>Sign out all devices</Button>
      </div>
      <Details className="border-0 pt-0">
        <p className="text-meta text-muted">Configure the allowed hosts in Settings › Security and access or your <code>.env</code> file.<code className="block">Setting: ACC_REMOTE_HOSTS</code></p>
      </Details>
      {link && (
        <p role="status" className="break-all text-note">
          <a className="font-mono underline" href={link.url}>{link.url}</a>
          <span className="ms-2 text-muted">Works once; expires in {left} s.</span>
        </p>
      )}
    </div>
  );
}
