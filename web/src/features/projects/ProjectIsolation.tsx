import { useState } from 'react';
import type { ProjectIsolation as Isolation, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { Button, Notice, TEXTAREA } from '../../shared/ui.tsx';

type Codex = 'default' | 'on' | 'off';
export const lines = (text: string) => [...new Set(text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];
export const added = (next: string[], was: string[] | undefined) => next.filter((x) => !(was ?? []).includes(x));

export function ListField({ id, label, hint, value, onChange }: { id: string; label: string; hint: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-meta font-medium">{label}</label>
      <p id={`${id}-hint`} className="text-meta text-muted">{hint}</p>
      <textarea id={id} aria-describedby={`${id}-hint`} rows={2} dir="ltr" className={`${TEXTAREA} font-mono`} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

// What the person opens in the agent sandbox for this project only; the server refuses credentials, ERZA's data and other projects.
export function ProjectIsolation({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const was = project.isolation;
  const [read, setRead] = useState((was?.readPaths ?? []).join('\n'));
  const [write, setWrite] = useState((was?.writePaths ?? []).join('\n'));
  const [reach, setReach] = useState((was?.privateNetwork ?? []).join('\n'));
  const [docker, setDocker] = useState(was?.docker === true);
  const [unattended, setUnattended] = useState((project.unattendedAllow ?? []).join('\n'));
  const [codex, setCodex] = useState<Codex>(was?.codexNetwork === undefined ? 'default' : was.codexNetwork ? 'on' : 'off');
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next: Isolation = { readPaths: lines(read), writePaths: lines(write), privateNetwork: lines(reach), ...(docker ? { docker: true as const } : {}), ...(codex === 'default' ? {} : { codexNetwork: codex === 'on' }) };
  const opens = [
    ...added(next.readPaths!, was?.readPaths).map((p) => `read ${p}`), ...added(next.writePaths!, was?.writePaths).map((p) => `write ${p}`),
    ...(docker && !was?.docker ? ['Docker'] : []), ...added(next.privateNetwork!, was?.privateNetwork).map((a) => `reach ${a}`),
    ...(codex === 'on' && was?.codexNetwork !== true ? ['Codex network'] : []),
    ...added(lines(unattended), project.unattendedAllow).map((c) => `run ${c} unattended`),
  ];
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { isolation: next, unattendedAllow: lines(unattended) } });
      setConfirm(null);
      toast({ title: 'Isolation saved' });
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="ps-isolation" className="space-y-3">
      <h2 id="ps-isolation" className="text-heading font-semibold">Agent isolation</h2>
      <p className="text-body text-muted">What this project's sandboxed agents may reach beyond the defaults. Sign-ins and keys, ERZA's data folder, other projects and ERZA's own ports are never opened, whatever is written here. Only you, on this computer, can open more; every change is written to Activity.</p>
      <ListField id="iso-read" label="Extra folders agents may read" hint="One absolute folder per line." value={read} onChange={setRead} />
      <ListField id="iso-write" label="Extra folders agents may change" hint="One absolute folder per line." value={write} onChange={setWrite} />
      <ListField id="iso-reach" label="Private network addresses agents may reach" hint="For agents only; workflow steps have their own list below. One per line: 192.168.1.20, 192.168.1.20:5432, 10.0.0.0/24 or [fd00::1]:80. This computer's own ports are open already; link-local and metadata addresses never are." value={reach} onChange={setReach} />
      <ListField id="iso-unattended" label="Commands unattended runs may also run" hint="One per line, beside the built-in build and test commands, such as gradle test or mvn verify. A shell or an interpreter is refused, and a flagged command still stops the run." value={unattended} onChange={setUnattended} />
      <label className="flex items-start gap-2.5 text-meta">
        <input type="checkbox" className="mt-0.5 size-4" checked={docker} onChange={(e) => setDocker(e.target.checked)} />
        <span className="min-w-0">
          <span className="block font-medium">Let agents use Docker</span>
          <span className="block text-muted">Docker can mount any folder of this computer into a container, sign-in folders included, so an agent with Docker can get around every folder rule above.</span>
        </span>
      </label>
      <label htmlFor="iso-codex" className="block text-meta font-medium">Codex network in its sandbox</label>
      <p id="iso-codex-hint" className="text-meta text-muted">Codex's sandbox cannot tell addresses apart: with network on, its commands also reach your local network and cloud metadata addresses. Your default is off on a cloud host.</p>
      <select id="iso-codex" aria-describedby="iso-codex-hint" className="h-9 rounded-[14px] border border-field bg-paper px-3 text-body" value={codex} onChange={(e) => setCodex(e.target.value as Codex)}>
        <option value="default">Your default</option><option value="on">On</option><option value="off">Off</option>
      </select>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {confirm ? (
        <Notice tone="warn" title="Open these for this project's agents?">
          <ul className="list-disc ps-5">{confirm.map((o) => <li key={o} dir="ltr">{o}</li>)}</ul>
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save()}>Open them</Button><Button onClick={() => setConfirm(null)}>Keep it closed</Button></span>
        </Notice>
      ) : <Button busy={busy} onClick={() => (opens.length ? setConfirm(opens) : void save())}>Save isolation settings</Button>}
    </section>
  );
}
