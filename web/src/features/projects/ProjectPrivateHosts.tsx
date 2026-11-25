import { useState } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { Button, Notice } from '../../shared/ui.tsx';
import { added, lines, ListField } from './ProjectIsolation.tsx';

// Not the agents' list: this one is read only by workflow steps whose approved manifest names the address.
export function ProjectPrivateHosts({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const [text, setText] = useState((project.privateHosts ?? []).join('\n'));
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = lines(text);
  const opens = added(next, project.privateHosts);
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { privateHosts: next } });
      setConfirm(null);
      toast({ title: 'Workflow addresses saved' });
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="ps-private-hosts" className="space-y-3">
      <h2 id="ps-private-hosts" className="text-heading font-semibold">Workflow steps on your network</h2>
      <p className="text-body text-muted">Private addresses, this computer included, that this project's workflow steps and its agent browser may reach, such as a service at home or a dev server on localhost:5173. A step reaches one only when its approved manifest names it; the agent browser reaches this computer only on a port listed here. ERZA's own ports never open. Agents' other tools do not use this list; theirs is under Agent isolation. Only you, on this computer, can add one; every change is written to Activity.</p>
      <ListField id="ps-hosts" label="Private addresses workflow steps may reach" hint="One per line: localhost, 127.0.0.1:8080, nas.local or [::1]:3000. No http:// and no path." value={text} onChange={setText} />
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {confirm ? (
        <Notice tone="warn" title="Let this project's workflow steps reach these?">
          <ul className="list-disc ps-5">{confirm.map((h) => <li key={h} dir="ltr">{h}</li>)}</ul>
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save()}>Allow them</Button><Button onClick={() => setConfirm(null)}>Keep them closed</Button></span>
        </Notice>
      ) : <Button busy={busy} onClick={() => (opens.length ? setConfirm(opens) : void save())}>Save workflow addresses</Button>}
    </section>
  );
}
