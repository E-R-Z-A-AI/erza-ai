import { LogIn, Plus, RefreshCw, ShieldCheck, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HealthResponse, McpCatalogEntry, McpConnection, McpConnectionResponse, McpConnectionsResponse, McpToolRule, ProjectListItem, ProjectMcpResponse } from '../../../../contracts/api.ts';
import { projectName } from '../../shared/personalSpace.ts';
import { api, ApiError } from '../../shared/api.ts';
import { saveDraft } from '../../shared/draft.ts';
import { toast } from '../../shared/toast.tsx';
import { Bay, Bidi, Button, Field, INPUT, Notice, PageHeader, StateCell, StateText, Strip, Tabs, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { WORDS } from '../../shared/words.ts';
import { ConnectionDetail } from './ConnectionDetail.tsx';
import { connectionLook, PIN } from './look.ts';
import { McpCatalog } from './McpCatalog.tsx';
import { NoVaultChoice, type NoVaultAnswer } from './NoVaultChoice.tsx';

const EMPTY = { name: '', url: '', header: '', value: '' };

export function McpView({ project, projects, health, onChanged, onGo }: { project: ProjectListItem | null; projects?: ProjectListItem[] | null; health?: HealthResponse | null; onChanged: () => Promise<void>; onGo: (view: string, projectId?: string | null) => void }) {
  const { data, error, reload, replace } = useResource<McpConnectionsResponse>('/api/mcp/connections');
  const projectMcp = useResource<ProjectMcpResponse>(project ? `/api/projects/${project.id}/mcp` : null);
  const toolsOf = (id: string) => projectMcp.data?.tools?.[id];
  const [tab, setTab] = useState<'connections' | 'catalog'>('connections');
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [failedAdd, setFailedAdd] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const enabled = new Set(project?.enabledMcp ?? []);
  const connections = data?.connections ?? null;
  const current = connections?.find((c) => c.id === selected) ?? null;

  const act = async (label: string, run: () => Promise<unknown>) => {
    setBusy(label); setFailure(null); setFailedAdd(label === 'add');
    try { await run(); } catch (e) { setFailure((e as Error).message); } finally { setBusy(null); }
  };
  const put = (next: McpConnection) => { if (data) replace({ ...data, connections: data.connections.map((c) => (c.id === next.id ? next : c)) }); };
  const post = (c: McpConnection, step: 'test' | 'trust') => act(`${step}:${c.id}`, async () => { put((await api<McpConnectionResponse>(`/api/mcp/connections/${c.id}/${step}`, { method: 'POST' })).connection); await projectMcp.reload(); });
  const toggle = (c: McpConnection, on: boolean): Promise<void> => act(`toggle:${c.id}`, async () => {
    projectMcp.replace(await api<ProjectMcpResponse>(`/api/projects/${project!.id}/mcp/${c.id}`, { method: 'PUT', body: { enabled: on } }));
    await onChanged();
    if (!on) toast({ title: `${c.name} turned off for ${project!.name}`, undo: () => toggle(c, true) });
  });
  const approve = (c: McpConnection) => act(`approve:${c.id}`, async () => projectMcp.replace(await api<ProjectMcpResponse>(`/api/projects/${project!.id}/mcp/${c.id}/approve`, { method: 'POST' })));
  const setRule = (c: McpConnection, tool: string, rule: McpToolRule) => act(`rule:${c.id}:${tool}`, async () => projectMcp.replace(await api<ProjectMcpResponse>(`/api/projects/${project!.id}/mcp/${c.id}/tools/${encodeURIComponent(tool)}`, { method: 'PUT', body: { rule } })));
  const remove = (c: McpConnection) => act(`remove:${c.id}`, async () => { await api(`/api/mcp/connections/${c.id}`, { method: 'DELETE' }); setSelected(null); await reload(); });
  const [noVault, setNoVault] = useState(false);
  const save = async () => {
    const r = await api<McpConnectionResponse>('/api/mcp/connections', { method: 'POST', body: { name: form.name, url: form.url, headers: form.header.trim() ? { [form.header.trim()]: form.value } : {} } });
    setForm(EMPTY);
    await reload();
    setSelected(r.connection.id);
  };
  const add = () => act('add', async () => {
    try { await save(); } catch (e) {
      if (e instanceof ApiError && e.code === 'mcp-secret-no-vault') { setNoVault(true); return; }
      throw e;
    }
  });
  const answerNoVault = (answer: NoVaultAnswer) => {
    if (!answer) { setNoVault(false); return; }
    void act('no-vault', async () => {
      try {
        await api(`/api/settings/ACC_MCP_SECRETS_NO_VAULT`, { method: 'PUT', body: { value: answer } });
        if (answer === 'plain') await save();
        else setFailure('Saved: secrets are never stored on this computer. Add the connection without the header, or configure a vault passphrase in Settings to encrypt them.');
      } finally { setNoVault(false); }
    });
  };
  // The sign-in finishes in another tab; coming back to this one re-reads the connections.
  const [signing, setSigning] = useState<string | null>(null);
  // Once the signed-in connection works, coming back to the tab reads nothing more.
  const signedIn = connections?.find((c) => c.id === signing)?.health.state === 'connected';
  useEffect(() => { if (signedIn) setSigning(null); }, [signedIn]);
  useEffect(() => {
    if (!signing) return;
    const back = () => { void reload(); };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [signing, reload]);
  const signIn = (c: McpConnection, client?: { clientId: string; clientSecret: string }) => act(`sign-in:${c.id}`, async () => {
    const r = await api<{ url: string | null; connection: McpConnection }>(`/api/mcp/connections/${c.id}/sign-in`, { method: 'POST', body: client ?? {} });
    put(r.connection);
    if (r.url) { window.open(r.url, '_blank', 'noopener'); setSigning(c.id); }
  });
  const signOut = (c: McpConnection) => act(`sign-out:${c.id}`, async () => { put((await api<McpConnectionResponse>(`/api/mcp/connections/${c.id}/sign-in`, { method: 'DELETE' })).connection); });
  // One at a time: each test starts the server, and several at once would compete for the same machine.
  const unchecked = (connections ?? []).filter((c) => c.health.state === 'untested' && !c.needsTrust && !c.signIn);
  const testAll = () => act('test-all', async () => {
    for (const c of unchecked) put((await api<McpConnectionResponse>(`/api/mcp/connections/${c.id}/test`, { method: 'POST' })).connection);
    await projectMcp.reload();
  });
  const usable = (c: McpConnection) => !c.projectId || c.projectId === project?.id;
  const useIt = (c: McpConnection) => { if (!project) return; saveDraft(project.id, `Use the ${c.name} tools to `); onGo('sessions', project.id); };

  return (
    <div className="space-y-6">
      <PageHeader title="MCP"
        sub="Connections give agents extra tools, such as reading a database or a calendar. Test one, then turn it on for a project: new chats there get it. Accounts such as Gmail, Slack or GitHub for workflow steps are connected on Apps."
        actions={tab === 'connections' ? <div className="flex flex-wrap gap-2">{unchecked.length > 0 && <Button icon={Zap} busy={busy === 'test-all'} disabled={busy !== null && busy !== 'test-all'} onClick={() => void testAll()}>Test the {unchecked.length} not checked</Button>}<Button icon={RefreshCw} busy={busy === 'rescan'} title="Reads the MCP configurations again" onClick={() => void act('rescan', async () => replace(await api<McpConnectionsResponse>('/api/mcp/connections?rescan=1')))}>Refresh</Button></div> : undefined} />
      <Tabs label="MCP sections" value={tab} onChange={setTab} tabs={[{ value: 'connections', label: 'Connections', count: connections?.length }, { value: 'catalog', label: 'Catalog' }]} />

      {tab === 'catalog' ? <McpCatalog onConnect={(entry: McpCatalogEntry) => { setForm({ ...EMPTY, name: entry.title.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60), url: entry.remoteUrl ?? '' }); setTab('connections'); }} /> : (
        <>
          {error && <Notice tone="bad" title="Could not load connections">{error}</Notice>}
          {failure && !failedAdd && <Notice tone="bad" title="That did not work">{failure}</Notice>}
          {data?.errors.map((e) => <Notice key={e} tone="warn" title="A configuration could not be read">{e}</Notice>)}
          {!project && <Notice tone="neutral" title="No project selected">Add a project to turn connections on for it. They can be tested without one.</Notice>}
          <div className={cx('grid gap-5', current && 'xl:grid-cols-[minmax(0,1fr)_var(--panel-w)]')}>
            <div className="min-w-0 space-y-5">
              <Bay title="Configured connections" count={connections?.length ?? 0} empty={connections ? 'No connection yet: none is set up in Claude Code, Codex, an added repository, or here.' : <span className="block min-h-72">Reading configurations…</span>}>
                {connections?.map((c) => (
                  <Strip key={c.id} selected={c.id === selected} onSelect={() => setSelected(c.id === selected ? null : c.id)} label={`Connection ${c.name}`}
                    state={<StateCell look={connectionLook(c, enabled.has(c.id) ? toolsOf(c.id)?.pin.state : undefined)} size="sm" />}
                    actions={c.id !== selected && <div className="flex justify-end gap-2 sm:w-44">
                      {c.signIn && c.health.state === 'needs-auth'
                        ? <Button icon={LogIn} busy={busy === `sign-in:${c.id}`} aria-label={`Sign in to ${c.name}`} onClick={() => void signIn(c)}>Sign in</Button>
                        : c.needsTrust
                        ? <Button icon={ShieldCheck} busy={busy === `trust:${c.id}`} aria-label={`Trust ${c.name}`} onClick={() => void post(c, 'trust')}>{WORDS.trust}</Button>
                        : <Button icon={Zap} busy={busy === `test:${c.id}`} aria-label={`Test ${c.name}`} onClick={() => void post(c, 'test')}>{WORDS.test}</Button>}
                      {project && usable(c) && !c.needsTrust && <Button className="min-w-20" busy={busy === `toggle:${c.id}`} aria-label={`${enabled.has(c.id) ? WORDS.turnOff : WORDS.turnOn} ${c.name}`} onClick={() => void toggle(c, !enabled.has(c.id))}>{enabled.has(c.id) ? WORDS.turnOff : WORDS.turnOn}</Button>}
                    </div>}>
                    <div className="min-w-0 flex-1 px-3 py-1.5">
                      <div className="flex flex-wrap items-baseline gap-x-2 text-body font-semibold"><Bidi className="break-all">{c.name}</Bidi>{enabled.has(c.id) && <span className="text-meta font-medium text-ok">{WORDS.on} in <Bidi>{project?.name}</Bidi></span>}{enabled.has(c.id) && toolsOf(c.id)?.pin.state === 'unpinned' && <span className="text-meta"><StateText look={PIN.unpinned} /></span>}</div>
                      <div className="bidi truncate font-mono text-meta text-muted" dir="auto" title={c.target}>{c.target}</div>
                      <div className="text-meta text-faint">From {c.origins.map((o) => (o === 'This repository' && c.projectId ? `${projectName(c.projectId, projects)}'s .mcp.json` : o)).join(', ')}</div>
                    </div>
                    <Field label="Tools" className="sm:w-16">{c.health.state === 'connected' ? String(c.health.tools.length) : '—'}</Field>
                  </Strip>
                ))}
              </Bay>

              {project && (
                <label className="flex items-start gap-2.5 px-1 text-body">
                  <input type="checkbox" className="mt-1 size-4" checked={project.keepRuntimeMcp === true}
                    onChange={(e) => void act('runtime-mcp', async () => { await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { keepRuntimeMcp: e.target.checked, confirmDangerous: e.target.checked } }); await onChanged(); })} />
                  <span className="min-w-0">
                    <span className="block font-medium">Also give chats in <Bidi>{project.name}</Bidi> the servers Claude Code already has</span>
                    <span className="block text-note text-muted">Such as claude.ai connectors and plugin servers, which ERZA cannot list or test. Off: Claude Code chats here get only the connections turned on above. Codex always loads its own.</span>
                  </span>
                </label>
              )}

              <form className="space-y-3 surface rounded-panel p-4" onSubmit={(e) => { e.preventDefault(); if (form.name.trim() && form.url.trim()) void add(); }}>
                <h2 className="text-heading font-semibold">Add a remote server</h2>
                {failure && failedAdd && <Notice tone="bad" title="Not added">{failure}</Notice>}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                  <label className="text-meta font-medium text-faint">Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="docs" spellCheck={false} className={cx('mt-0.5', INPUT)} /></label>
                  <label className="text-meta font-medium text-faint">Address<input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://mcp.example.com/mcp" spellCheck={false} className={cx('mt-0.5 font-mono', INPUT)} /></label>
                  <label className="text-meta font-medium text-faint">Header (optional)<input value={form.header} onChange={(e) => setForm({ ...form, header: e.target.value })} placeholder="Authorization" spellCheck={false} className={cx('mt-0.5', INPUT)} /></label>
                  <label className="text-meta font-medium text-faint">Header value<input type="password" autoComplete="new-password" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder="Bearer …" className={cx('mt-0.5', INPUT)} /></label>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="min-w-0 text-note text-muted">Only a server reached at an address can be added here; a local program is added in Claude Code or Codex and then shows above. The header value stays on this computer and is never shown again.</p>
                  <Button type="submit" tone="primary" icon={Plus} busy={busy === 'add'} disabled={!form.name.trim() || !form.url.trim()}>Add connection</Button>
                </div>
              </form>
            </div>

            {current && (
              <ConnectionDetail key={current.id} c={current} project={project} on={enabled.has(current.id)} tools={toolsOf(current.id)} health={health} busy={busy} redirect={data?.signInRedirect}
                onTest={() => void post(current, 'test')} onTrust={() => void post(current, 'trust')} onSignIn={(client) => void signIn(current, client)} onSignOut={() => void signOut(current)} onToggle={(on) => void toggle(current, on)}
                onApprove={() => void approve(current)} onRule={(tool, rule: McpToolRule) => void setRule(current, tool, rule)} onUse={() => useIt(current)}
                onRemove={() => void remove(current)} onClose={() => setSelected(null)} />
            )}
          </div>
        </>
      )}
      <NoVaultChoice open={noVault} busy={busy === 'no-vault'} onAnswer={answerNoVault} />
    </div>
  );
}
