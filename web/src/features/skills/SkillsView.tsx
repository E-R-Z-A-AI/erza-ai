import { AlertTriangle, Copy, Play, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ProjectListItem, SessionsResponse, SkillDetail, SkillPin, SkillResponse, SkillsResponse, SkillSummary } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { saveDraft, takeFocus } from '../../shared/draft.ts';
import { bytes, plural, when } from '../../shared/format.ts';
import { settings } from '../../shared/settings.ts';
import { STATUS, type StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Button, DetailHead, DetailPanel, Details, EmptyState, Facts, Filter, NextStep, Notice, PageHeader, PathText, ProjectMark, SearchInput, Skeleton, StateCell, Strip, cx } from '../../shared/ui.tsx';
import { useKept } from '../../shared/useKept.ts';
import { WORDS } from '../../shared/words.ts';
import { toast } from '../../shared/toast.tsx';
import { useResource } from '../../shared/useResource.ts';
import { LinkedSkills } from './LinkedSkills.tsx';
import { SkillRepair } from './SkillRepair.tsx';
import { SkillReview } from './SkillReview.tsx';
import { SkillSources } from './SkillSources.tsx';

const ON: StateLook = { ...STATUS.verified, label: WORDS.on };
const OFF: StateLook = { ...STATUS['not-configured'], label: WORDS.off, hint: 'Found on this machine; not turned on for this project' };
const FOUND: StateLook = { ...STATUS['not-configured'], label: 'Found', hint: 'Found on this machine; nobody has reviewed it here' };
const CHANGED: StateLook = { label: 'Changed', tone: 'warn', icon: AlertTriangle, hint: 'Its files changed since it was turned on' };
const SCOPE: Record<string, string> = { user: 'Yours', plugin: 'Plugin', project: 'Repository' };
// A collection that is a folder path reads by its last two folders; the full path stays in Details.
const shortWhere = (collection: string) => { const parts = collection.split(/[\\/]/).filter(Boolean); return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : collection; };
const FILE_KIND: Record<string, string> = { script: 'Scripts', reference: 'References', asset: 'Assets', other: 'Other files' };

interface Use { supplied: number; opened: number }

export function SkillsView({ project, onChanged, onGo }: { project: ProjectListItem | null; onChanged: () => Promise<void>; onGo: (view: string, projectId?: string | null) => void }) {
  const [query, setQuery] = useKept('skills:query', '');
  const [scope, setScope] = useKept('skills:scope', '');
  const [collection, setCollection] = useKept('skills:collection', '');
  const [onlyEnabled, setOnlyEnabled] = useKept('skills:enabled', false);
  const [page, setPage] = useState<SkillsResponse | null>(null);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => takeFocus('skills'));
  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const ticket = useRef(0);
  const enabled = new Set(project?.enabledSkills ?? []);
  const projectId = project?.id ?? null;
  const sessions = useResource<SessionsResponse>(projectId ? `/api/sessions?projectId=${encodeURIComponent(projectId)}` : null).data?.sessions ?? [];
  const use = (id: string): Use => ({
    supplied: sessions.filter((s) => s.capabilities?.skills.some((k) => k.id === id)).length,
    opened: sessions.filter((s) => (s.skillsOpened ?? []).includes(id)).length,
  });
  const pins = useResource<{ pins: Record<string, SkillPin> }>(projectId ? `/api/projects/${projectId}/skills/pins` : null);
  const changed = (id: string) => enabled.has(id) && pins.data?.pins[id]?.changedSinceEnabled === true;
  const look = (s: SkillSummary): StateLook => (!project ? FOUND : changed(s.id) ? CHANGED : enabled.has(s.id) ? ON : OFF);
  const usedText = (s: SkillSummary) => {
    const u = use(s.id);
    return u.supplied ? `given to ${plural(u.supplied, 'chat')}, opened in ${u.opened}` : 'not used yet';
  };

  // Only the newest question is answered on screen; an earlier answer arriving late is dropped.
  const load = useCallback(async (offset: number, rescan = false) => {
    const mine = ++ticket.current;
    setLoading(true); setError(null);
    const params = new URLSearchParams({ q: query, scope, collection, offset: String(offset) });
    if (onlyEnabled && projectId) params.set('project', projectId);
    if (rescan) params.set('rescan', '1');
    try {
      const r = await api<SkillsResponse>(`/api/skills?${params}`);
      if (mine !== ticket.current) return;
      setPage(r);
      setSkills((held) => (offset === 0 ? r.skills : [...held, ...r.skills]));
    } catch (e) { if (mine === ticket.current) setError((e as Error).message); }
    finally { if (mine === ticket.current) setLoading(false); }
  }, [query, scope, collection, onlyEnabled, projectId]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(0); }, settings.searchDebounceMs);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    setDetail(null);
    if (!selected) return;
    let live = true;
    api<SkillResponse>(`/api/skills/${selected}`).then((r) => { if (live) setDetail(r.skill); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [selected]);

  const toggle = async (skill: SkillSummary, on: boolean) => {
    if (!project) return;
    setBusy(skill.id); setError(null);
    try {
      await api(`/api/projects/${project.id}/skills/${skill.id}`, { method: 'PUT', body: { enabled: on } });
      await onChanged();
      if (!on) toast({ title: `${skill.name} turned off for ${project.name}`, undo: () => toggle(skill, true) });
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const useIt = async (skill: SkillSummary) => {
    if (!project) return;
    if (!enabled.has(skill.id)) await toggle(skill, true);
    saveDraft(project.id, `Use the ${skill.name} skill to `);
    onGo('sessions', project.id);
  };
  const repin = async (skill: SkillSummary) => {
    if (!project) return;
    setBusy(skill.id); setError(null);
    try { await api(`/api/projects/${project.id}/skills/${skill.id}/pin`, { method: 'POST', body: {} }); await pins.reload(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };
  const foreign = (s: SkillSummary) => !!s.projectId && s.projectId !== project?.id;
  const filtered = !!(query || scope || collection || onlyEnabled);
  const total = page?.scopes.reduce((n, f) => n + f.count, 0) ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader title="Skills"
        sub={<>Written instructions an agent can follow for one kind of work{page ? `: ${plural(total, 'skill')} found on this machine, read ${when(page.scannedAt)}` : ''}. Turn one on for a project and its chats can use it. ERZA never runs a skill's scripts.</>}
        actions={<Button icon={RefreshCw} busy={loading} onClick={() => void load(0, true)} title="Looks for skills on this machine again">Refresh</Button>} />
      {error && <Notice tone="bad" title={page ? 'That did not work' : 'Skills did not load'} onRetry={page ? undefined : () => void load(0)}>{error}</Notice>}
      {page?.errors.map((e) => <Notice key={e} tone="warn" title="A skill location could not be read">{e}</Notice>)}
      <SkillSources onChanged={() => void load(0, true)} />
      {!project && <Notice tone="neutral" title="No project selected">Add a project to turn skills on for it. The library can be browsed without one.</Notice>}

      <div className="flex flex-wrap items-end gap-3 surface rounded-panel p-3" role="search">
        <SearchInput value={query} onChange={setQuery} placeholder="Search name, description, collection" label="Search skills" />
        <Filter label="Source" value={scope} onChange={setScope} options={(page?.scopes ?? []).map((f) => ({ value: f.value, label: `${SCOPE[f.value] ?? f.value} (${f.count})` }))} />
        <Filter label="Collection" value={collection} onChange={setCollection} options={(page?.collections ?? []).map((f) => ({ value: f.value, label: `${f.value} (${f.count})` }))} />
        {project && (
          <label className="flex h-9 items-center gap-2 text-body text-ink">
            <input type="checkbox" checked={onlyEnabled} onChange={(e) => setOnlyEnabled(e.target.checked)} className="size-4" /> {WORDS.on} in <Bidi className="inline-block max-w-40 truncate align-bottom font-medium">{project.name}</Bidi>
          </label>
        )}
        {filtered && <Button tone="quiet" onClick={() => { setQuery(''); setScope(''); setCollection(''); setOnlyEnabled(false); }}>Clear</Button>}
      </div>

      <div className={cx('grid gap-5', selected && 'xl:grid-cols-[minmax(0,1fr)_var(--panel-w)]')}>
        <div className="min-w-0 space-y-3">
          {!page ? (!error && <Skeleton shape="rows" rows={6} label="Reading skills…" />) : skills.length === 0 && !filtered
            ? (
              <EmptyState icon={Sparkles} title="No skill was found.">
                Add a skill folder above, install a pack from Packs, or add skills to a project, then Refresh.
                <Details label="Where ERZA looks" className="mt-2 border-0 pt-0">
                  <p className="text-meta text-muted">Skills are folders with a <code>SKILL.md</code> under <code>~/.claude/skills</code>, <code>~/.agents/skills</code>, <code>~/.codex/skills</code>, an installed plugin, or a project.</p>
                </Details>
              </EmptyState>
            )
            : (
              <Bay title={filtered ? 'Matching skills' : 'All skills'} count={page?.total ?? 0} empty="No skill matches these filters.">
                {skills.map((s) => (
                  <Strip key={s.id} selected={s.id === selected} onSelect={() => setSelected(s.id === selected ? null : s.id)} label={`Skill ${s.name}${s.sameName ? ` (${SCOPE[s.scope] ?? s.scope}, ${s.collection})` : ''}`}
                    state={<StateCell look={look(s)} size="sm" />}
                    actions={project && !foreign(s) ? (
                      <Button className="max-w-56 min-w-20" busy={busy === s.id} aria-label={`${enabled.has(s.id) ? WORDS.turnOff : WORDS.turnOn} ${s.name} for ${project.name}`} onClick={() => void toggle(s, !enabled.has(s.id))}>
                        <span className="truncate">{enabled.has(s.id) ? WORDS.turnOff : WORDS.turnOn}<span className="max-sm:hidden"> for <Bidi>{project.name}</Bidi></span></span>
                      </Button>
                    ) : undefined}>
                    <div className="min-w-0 flex-1 space-y-1 px-3 py-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <Bidi line className="display text-heading font-medium">{s.name}</Bidi>
                        {s.sameName > 0 && <span className="rounded-cell bg-sunk px-1.5 text-meta font-medium text-muted" title="Another skill has this name with different text; the source and file tell them apart">{plural(s.sameName + 1, 'version')}</span>}
                      </div>
                      <Bidi as="p" line className="line-clamp-2 text-note text-muted">{s.description || 'No description.'}</Bidi>
                      <div className="truncate text-meta text-faint" title={s.collection}>{SCOPE[s.scope] ?? s.scope} · <Bidi>{shortWhere(s.collection)}</Bidi>{s.alsoIn && s.alsoIn.length > 0 && <> · also in <Bidi>{s.alsoIn.map((a) => shortWhere(a.collection)).join(', ')}</Bidi></>}{s.origin && <> · <Bidi>{s.origin.repo.replace(/^https:\/\//, '')}</Bidi> · Licence {s.origin.license}</>}</div>
                    </div>
                  </Strip>
                ))}
              </Bay>
            )}
          {page && skills.length < page.total && <Button tone="quiet" busy={loading} onClick={() => void load(skills.length)}>Show more ({page.total - skills.length} not shown)</Button>}
        </div>

        {selected && (
          <DetailPanel label={`Skill ${detail?.name ?? ''}`} anchor={selected} onClose={() => setSelected(null)}>
            {!detail ? <div className="text-body text-muted" role="status">Reading the skill…</div> : (
              <>
                <DetailHead title={<Bidi>{detail.name}</Bidi>} summary={<Bidi as="p" className="break-words">{detail.description || `A skill named ${detail.name}, with no description.`}</Bidi>}
                  look={look(detail)} where={<>{SCOPE[detail.scope] ?? detail.scope}{project && ` · ${usedText(detail)}`}</>} />
                {foreign(detail) ? <Notice tone="neutral" title="Belongs to another project">This skill lives in another project's repository and can be turned on only there.</Notice>
                  : !project ? <NextStep note="Choose a project to turn it on there." />
                  : changed(detail.id) ? (
                    <NextStep note="Its files changed since it was turned on. Read the instructions below first; accepting keeps it on with the files as they are now.">
                      <Button tone="primary" icon={ShieldCheck} busy={busy === detail.id} onClick={() => void repin(detail)}>Accept this version</Button>
                      <Button tone="quiet" busy={busy === detail.id} onClick={() => void toggle(detail, false)}>{WORDS.turnOff} for <Bidi>{project.name}</Bidi></Button>
                    </NextStep>
                  ) : enabled.has(detail.id) ? (
                    <NextStep note={<>Opens a new chat in <Bidi>{project.name}</Bidi> that names this skill.</>}>
                      <Button tone="primary" icon={Play} onClick={() => void useIt(detail)}>Use it in <Bidi>{project.name}</Bidi></Button>
                      <Button tone="quiet" busy={busy === detail.id} onClick={() => void toggle(detail, false)}>{WORDS.turnOff} for <Bidi>{project.name}</Bidi></Button>
                    </NextStep>
                  ) : (
                    <NextStep note={<>New chats in <Bidi>{project.name}</Bidi> are told its name, purpose and file; the agent reads the file itself. Nothing runs from here.</>}>
                      <Button tone="primary" busy={busy === detail.id} onClick={() => void toggle(detail, true)}>{WORDS.turnOn} for <Bidi>{project.name}</Bidi></Button>
                      <Button tone="quiet" icon={Play} onClick={() => void useIt(detail)}>Use it in <Bidi>{project.name}</Bidi></Button>
                    </NextStep>
                  )}
                {detail.warnings && detail.warnings.length > 0 && <Notice tone="warn" title="Differs from the Agent Skills spec"><ul className="list-disc ps-4">{detail.warnings.map((w) => <li key={w}>{w}</li>)}</ul><p className="mt-1 text-note text-muted">The skill is still listed and can be used; this is for the author to fix.</p></Notice>}
                {detail.sameName > 0 && <Notice tone="neutral" title={`${plural(detail.sameName, 'other version')} of this skill with different text`}>Check the source and file under Details before turning it on: chats are told the file path, so the one turned on is the one used.</Notice>}
                <SkillRepair skillId={detail.id} skillName={detail.name} />
                <SkillReview detail={detail} />
                <section className="space-y-1.5">
                  <h3 className="text-body font-semibold text-muted">Instructions</h3>
                  <pre tabIndex={0} dir="auto" className="bidi max-h-[50vh] overflow-auto rounded-box border border-rule bg-sunk px-3 py-2 text-note leading-relaxed whitespace-pre-wrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">{detail.body || 'This skill file has no instructions yet.'}</pre>
                  {detail.truncated && <p className="text-note text-muted">Only the first part of a long file is shown.</p>}
                </section>
                <LinkedSkills links={detail.links} onOpen={setSelected} />
                <Details>
                  <Facts rows={[
                    ['Source', <>{SCOPE[detail.scope] ?? detail.scope} · <Bidi>{detail.collection}</Bidi></>],
                    ['File', <span className="flex items-start gap-1"><PathText path={detail.path} /><button type="button" aria-label="Copy the file path" title="Copy the file path" className="shrink-0 rounded p-0.5 text-faint hover:text-ink" onClick={() => void navigator.clipboard?.writeText(detail.path)}><Copy className="size-3.5" /></button></span>],
                    ...(detail.version ? [['Version', <Bidi>{detail.version}</Bidi>] as [string, ReactNode]] : []),
                    ...(detail.compatibility ? [['Compatibility', <Bidi>{detail.compatibility}</Bidi>] as [string, ReactNode]] : []),
                    ...(detail.allowedTools ? [['Allowed tools', <code className="break-all">{detail.allowedTools}</code>] as [string, ReactNode]] : []),
                    ...(detail.license ? [['License', <Bidi>{detail.license}</Bidi>] as [string, ReactNode]] : []),
                    ...Object.entries(detail.metadata).map(([k, v]) => [k, <Bidi>{v}</Bidi>] as [string, ReactNode]),
                    ...(detail.disclosure ? [['Fingerprint', <code>{detail.disclosure.fingerprint.slice(0, 12)}</code>] as [string, ReactNode]] : []),
                    ['Reviewed', 'Not by this app. It was found on this machine; read the instructions before turning it on.'],
                    ['Runs through', 'An agent chat in a project where it is on. Nothing runs from this page.'],
                    ...(project ? [['Project', <ProjectMark id={project.id} name={<Bidi>{project.name}</Bidi>} />] as [string, ReactNode]] : []),
                  ]} />
                  {detail.files.length > 0 && (
                    <section className="space-y-1.5">
                      <h3 className="text-body font-semibold text-muted">Bundled files <span className="font-normal text-faint">{detail.files.length}{detail.filesTruncated ? '+' : ''}</span></h3>
                      {Object.entries(FILE_KIND).map(([kind, title]) => {
                        const files = detail.files.filter((f) => f.kind === kind);
                        return files.length === 0 ? null : (
                          <div key={kind}>
                            <div className="text-label font-medium text-faint">{title}</div>
                            <ul className="font-mono text-note">{files.map((f) => <li key={f.path} className="flex justify-between gap-3"><span className="min-w-0 break-all">{f.path}</span><span className="shrink-0 text-faint">{bytes(f.bytes)}</span></li>)}</ul>
                          </div>
                        );
                      })}
                    </section>
                  )}
                </Details>
              </>
            )}
          </DetailPanel>
        )}
      </div>
    </div>
  );
}
