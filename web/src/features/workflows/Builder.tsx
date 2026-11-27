import { ArrowLeft, Copy, History, MoreHorizontal, Trash2, PanelRight, Play, Plus, Redo2, Rocket, Undo2, Upload, Users, X, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ButtonHTMLAttributes } from 'react';
import { openSessionNext, takeFocus } from '../../shared/draft.ts';
import { agentOptions } from '../agents/index.ts';
import type { AgentProfilesResponse, CapabilitiesResponse, PersonasResponse } from '../../../../contracts/api.ts';
import type { HeldVersion } from '../../../../contracts/permissions.ts';
import type { CanvasNote, NodeInfo, NodeRegistryResponse, ValidationIssue, WorkflowDefinition, WorkflowPublishResponse, WorkflowToolsResponse, WorkflowVersion } from '../../../../contracts/workflows.ts';
import { api } from '../../shared/api.ts';
import { CAPABILITIES_PATH } from '../../shared/capabilities.ts';
import { settings } from '../../shared/settings.ts';
import { toast, toastError, useToastBelow } from '../../shared/toast.tsx';
import { Button, Notice, Pending, Popover, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { Canvas } from './Canvas.tsx';
import { ConflictView } from './ConflictView.tsx';
import { DeleteWorkflow } from './DeleteWorkflow.tsx';
import { duplicateNodes } from './duplicate.ts';
import { forkWorkflow } from './forkWorkflow.ts';
import { HistoryDialog } from './HistoryDialog.tsx';
import type { CreatorEntry } from './creator/catalog.ts';
import { StepMenu } from './creator/StepMenu.tsx';
import type { AgentTab } from './details/agent/agentModel.ts';
import { followingKey, renameKey } from './keys.ts';
import { setDoneWhen, setExpects, setOnError, setWorkflowSettings } from './nodeSettings.ts';
import { StepDetails } from './details/StepDetails.tsx';
import { useTests } from './tests/useTests.ts';
import { ExportDialog } from './publish/ExportDialog.tsx';
import { DeliveryDialog } from '../delivery/index.ts';
import { LiveSwitch } from './publish/LiveSwitch.tsx';
import { ApproveDialog, type PendingApproval } from './publish/ApproveDialog.tsx';
import { manifestLines } from './publish/manifestWords.ts';
import { useManifestNames } from './publish/useManifestNames.ts';
import { tidy } from './layout.ts';
import { SPACING } from './spacing.ts';
import { addNode, addStart, between as midpoint, connect, portsOf, removeEdge, removeNode, renameNode, setConfig, setWhen, spliceEdge, toggleOff, writtenKey, type Doc } from './model.ts';
import { presetConfig } from './presets.ts';
import { ProblemList } from './ProblemList.tsx';
import { RunPanel } from './RunPanel.tsx';
import { isSystem } from './types.ts';
import { ProjectChip } from './project-link/ProjectChip.tsx';
import { TypeBadge } from './TypeBadge.tsx';
import { useDraft } from './useDraft.ts';
import { useRun } from './useRun.ts';
import { useWide } from './useWide.ts';
import { SampleBadge, useSample } from '../sample/index.ts';

type VersionRow = Omit<WorkflowVersion, 'definition'>;
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'default' | 'quiet'; busy?: boolean };
const SAVE: Record<string, string> = { saved: 'Saved', dirty: 'Unsaved changes', saving: 'Saving…', failed: 'Not saved' };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const fieldOf = (pointer: string) => /\/config\/([^/]+)/.exec(pointer)?.[1] ?? null;

export function Builder({ projectId, workflowId, nodeId, onBack, onConnect }: { projectId: string; workflowId: string; nodeId: string | null; onBack: () => void; onConnect?: (service?: string) => void }) {
  const [header, setHeader] = useState<HTMLElement | null>(null);
  useToastBelow(header);
  const d = useDraft(workflowId);
  const caps = useResource<CapabilitiesResponse>(CAPABILITIES_PATH).data;
  const sample = useSample();
  const registry = useResource<NodeRegistryResponse>('/api/workflow-nodes');
  const personas = useResource<PersonasResponse>(projectId ? `/api/personas?project=${encodeURIComponent(projectId)}` : '/api/personas').data;
  const profiles = useResource<AgentProfilesResponse>('/api/agents/profiles').data;
  const nameOf = useManifestNames();
  const tools = useResource<WorkflowToolsResponse>('/api/workflow-tools').data ?? null;
  const versions = useResource<{ versions: VersionRow[] }>(`/api/workflows/${encodeURIComponent(workflowId)}/versions`);
  const held = useResource<{ held: HeldVersion | null }>(`/api/workflows/${encodeURIComponent(workflowId)}/held-version`);
  const run = useRun(workflowId);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    const take = () => { const id = takeFocus('workflows'); if (id) { run.open(id); setTesting(true); } };
    const onHash = () => { if (window.location.hash.split('/')[3] === encodeURIComponent(workflowId)) take(); };
    take();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [run.open, workflowId]);
  const [edge, setEdge] = useState<number | null>(null);
  const [history, setHistory] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [refused, setRefused] = useState<ValidationIssue[] | null>(null);
  const [gate, setGate] = useState<string | null>(null);
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const tests = useTests(workflowId);
  const [aim, setAim] = useState<{ node: string | null; field: string | null } | null>(null);
  const [published, setPublished] = useState<WorkflowDefinition | null>(null);
  const wide = useWide();
  const [menu, setMenu] = useState(false);
  const [full, setFull] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [clients, setClients] = useState(false);
  const [right, setRight] = useState<boolean | null>(null);
  const [forking, setForking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [splice, setSplice] = useState<number | null>(null);
  const [placeAt, setPlaceAt] = useState<{ x: number; y: number } | null>(null);
  const [upTo, setUpTo] = useState<string | null>(null);
  const [after, setAfter] = useState<{ node: string; port: string } | null>(null);
  const [agentTab, setAgentTab] = useState<AgentTab>('model');
  const [offer, setOffer] = useState<{ node: string; from: string; to: string } | null>(null);

  const { workflow, doc } = d;
  const publishedId = workflow?.publishedVersionId ?? null;
  const publishedNumber = versions.data?.versions.find((v) => v.id === publishedId)?.number ?? null;
  useEffect(() => {
    let live = true;
    setPublished(null);
    if (publishedId) void api<{ version: WorkflowVersion }>(`/api/workflows/${encodeURIComponent(workflowId)}/versions/${publishedId}`).then((r) => { if (live) setPublished(r.version.definition); }).catch(() => undefined);
    return () => { live = false; };
  }, [workflowId, publishedId]);

  const infos = useMemo(() => new Map((registry.data?.nodes ?? []).map((n) => [n.type, n])), [registry.data]);
  const may = (verb: string) => !!workflow && (caps?.scopes.some((s) => s.resources.workflows?.includes(verb)) ?? false);
  const system = !!workflow && isSystem(workflow);
  const canChange = may('change') && !d.conflict && !system;
  const canRun = may('run') && !system;
  const showMenu = canChange && menu;
  const showRight = right ?? wide;

  useEffect(() => { if (nodeId && !wide) setRight(true); }, [nodeId, wide]);
  useEffect(() => {
    const open = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || t.closest('input, textarea, select, [contenteditable], dialog')) return;
      if (!canChange) return;
      e.preventDefault();
      setMenu(true);
    };
    window.addEventListener('keydown', open);
    return () => window.removeEventListener('keydown', open);
  }, [canChange]);
  useEffect(() => { if (!nodeId) setFull(false); }, [nodeId]);
  const closeMenu = (refocus = false) => { setMenu(false); setAfter(null); setSplice(null); setPlaceAt(null); if (refocus) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-open-steps]')?.focus()); };
  const select = (id: string | null) => { window.location.hash = `/workflows/${projectId}/${workflowId}${id ? `/${id}` : ''}`; };
  const node = doc?.def.nodes.find((n) => n.id === nodeId) ?? null;

  useEffect(() => {
    if (!aim || (aim.node ? nodeId !== aim.node : edge === null)) return;
    const frame = requestAnimationFrame(() => {
      const byField = aim.field ? document.querySelector<HTMLElement>(`[data-field="${CSS.escape(aim.field)}"]`) : null;
      (byField ?? (aim.node ? document.querySelector<HTMLElement>(`[data-node="${CSS.escape(aim.node)}"] [data-main]`) : null))?.focus();
      setAim(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [aim, nodeId, edge]);

  if (d.error) return <Pending error={d.error} failed="This workflow did not load" onRetry={() => void d.reload()} label="Opening the workflow…" />;
  if (!doc || !workflow || !registry.data) return <Pending error={registry.error} failed="The step types did not load" onRetry={() => void registry.reload()} label="Opening the workflow…" />;

  const apply = (next: Doc, tag = '') => d.edit(next, tag);
  const positions = doc.layout.nodes;
  const info = (type: string): NodeInfo | undefined => infos.get(type);
  const tryConnect = (from: string, fromPort: string, to: string, toPort: string): string | null => {
    const r = connect(doc, infos, from, fromPort, to, toPort);
    if (!r.ok) return r.reason;
    apply(r.doc);
    return null;
  };
  const dropNodes = (ids: string[]) => { apply(ids.reduce(removeNode, doc)); if (nodeId && ids.includes(nodeId)) select(null); };
  const duplicate = (ids: string[], times: number): string[] => {
    const step = settings.builderGridPx * 2 * (times + 1);
    const copy = duplicateNodes(doc, ids, { x: step, y: step });
    if (copy.ids.length) apply(copy.doc);
    return copy.ids;
  };
  const addFrom = (node: string, port: string) => { setAfter({ node, port }); setMenu(true); };
  const insertOn = (i: number) => { const e = doc.def.edges[i]; if (!e) return; setSplice(i); setAfter({ node: e.from, port: e.fromPort }); setMenu(true); };
  const addAt = (at: { x: number; y: number }) => { setPlaceAt(at); setMenu(true); };
  const toggle = (ids: string[]) => apply(toggleOff(doc, ids));
  const renameFocus = (id: string) => { select(id); setRight(true); setFull(false); setAim({ node: id, field: 'name' }); };
  const runTo = (id: string) => {
    setUpTo(id);
    setTesting(true);
    if (Object.keys((doc.def.inputs.properties ?? {}) as object).length === 0) void run.start({}, id);
  };
  const notes = doc.layout.notes ?? [];
  const setNotes = (next: CanvasNote[], tag = '') => apply({ ...doc, layout: { ...doc.layout, notes: next } }, tag);
  const dropEdge = (i: number) => { apply(removeEdge(doc, i)); setEdge(null); };

  const add = (kind: NodeInfo, config?: Record<string, unknown>) => {
    if (kind.category === 'trigger') {
      const started = addStart(doc, kind, { x: 0, y: 0 });
      apply(config ? setConfig(started.doc, started.id, config) : started.doc);
      closeMenu();
      select(started.id);
      setEdge(null);
      return;
    }
    if (splice !== null) {
      const placed = addNode(doc, kind, midpoint(doc, splice) ?? { x: 0, y: 0 });
      const made = config ? setConfig(placed.doc, placed.id, config) : placed.doc;
      const r = spliceEdge(made, infos, splice, placed.id);
      if (!r.ok) { toast({ tone: 'bad', title: r.reason }); return; }
      apply(r.doc);
      closeMenu();
      select(placed.id);
      setEdge(null);
      return;
    }
    const anchor = placeAt ? null : (after && doc.def.nodes.find((n) => n.id === after.node)) || node;
    const free = anchor && (after && anchor.id === after.node ? after.port : portsOf(anchor, info(anchor.type)).out.find((p) => !doc.def.edges.some((e) => e.from === anchor.id && e.fromPort === p)));
    const from = anchor ? positions[anchor.id] : null;
    const taken = anchor ? doc.def.edges.filter((e) => e.from === anchor.id).length : 0;
    const at = placeAt ?? (from ? { x: from.x + settings.builderColumnPx, y: from.y + taken * settings.builderRowPx } : { x: 0, y: Math.max(0, ...Object.values(positions).map((q) => q.y)) + settings.builderRowPx });
    const placed = addNode(doc, kind, at);
    const made = config ? { id: placed.id, doc: setConfig(placed.doc, placed.id, config) } : placed;
    const linked = anchor && free ? connect(made.doc, infos, anchor.id, free, made.id, portsOf({ id: made.id, type: kind.type, config: {} }, kind).in[0] ?? 'in') : null;
    apply(linked?.ok ? linked.doc : made.doc);
    closeMenu();
    select(made.id);
    setEdge(null);
  };

  const pick = (e: CreatorEntry) => add(e.info, e.preset ? presetConfig(e.preset, tools?.connections ?? []) : undefined);

  const rename = (id: string, name: string): string | null => {
    const r = renameNode(doc, id, name.trim());
    if (!r.ok) return r.reason;
    apply(r.doc);
    const was = doc.def.nodes.find((n) => n.id === id);
    const current = was ? writtenKey(was) : undefined;
    const to = was ? followingKey(doc.def, id, name.trim(), was.type, current) : null;
    setOffer(to ? { node: name.trim(), from: String(current), to } : null);
    if (nodeId === id) select(name.trim());
    return null;
  };

  const focusIssue = (i: ValidationIssue) => {
    if (i.edgeIndex !== undefined) { setEdge(i.edgeIndex); select(null); setAim({ node: null, field: 'when' }); return; }
    if (i.nodeId) { setEdge(null); select(i.nodeId); setAim({ node: i.nodeId, field: fieldOf(i.pointer) }); }
  };

  const publish = async (confirmTests = false) => {
    setRefused(null); setGate(null);
    const errors = d.issues.filter((i) => i.level === 'error');
    if (errors.length) { setRefused(errors); return; }
    setPublishing(true);
    try {
      await d.flushNow();
      const r = await api<WorkflowPublishResponse>(`/api/workflows/${encodeURIComponent(workflowId)}/publish`, { method: 'POST', ...(confirmTests ? { body: { confirmTests: true } } : {}) });
      if (r.approval === 'required') setApproval({ workflowId, versionId: r.version.id, number: r.version.number, hash: r.manifestHash, lines: manifestLines(r.diff.added, nameOf), asksThreeWayOff: r.manifest.threeWayOff });
      else toast({ title: `Published version ${r.version.number}` });
      await d.reload();
      await versions.reload();
      await held.reload();
    } catch (e) {
      if ((e as { code?: string }).code === 'workflow-tests-failed') { setGate((e as Error).message); setTesting(true); } else toastError('Not published', e);
      await d.reload();
    } finally { setPublishing(false); }
  };

  const errors = d.issues.filter((i) => i.level === 'error').length;
  const isPublished = published !== null && same(published, doc.def);
  const owner = workflow.ownerId.replace(/^[a-z]+:/, '');
  const runResult = run.detail && run.nodes ? { detail: run.detail, nodes: run.nodes } : null;
  const editCopy = async () => {
    setForking(true);
    try { const id = await forkWorkflow(workflow, d.draftOf()); window.location.hash = `/workflows/${projectId}/${id}`; } catch (e) { toastError('No copy made', e); } finally { setForking(false); }
  };

  const Act = ({ icon, label, ...rest }: { icon: LucideIcon; label: string } & Omit<ButtonProps, 'icon'>) => <Button icon={icon} aria-label={label} {...rest}><span className="max-sm:hidden">{label}</span></Button>;
  const stateText = isPublished ? `Published, version ${publishedNumber}` : publishedId ? 'Draft, changed since publishing' : 'Draft';

  return (
    <div className="flex h-full flex-col bg-ground">
      <header ref={setHeader} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-rule bg-paper px-3 py-2">
        <Button icon={ArrowLeft} tone="quiet" onClick={onBack}>Exit</Button>
        <h1 className="display min-w-0 max-w-[40ch] basis-[55%] flex-1 truncate text-heading font-semibold sm:flex-none sm:basis-auto">{workflow.name}</h1>
        {sample.workflow(workflowId) && <SampleBadge />}
        <TypeBadge workflow={workflow} />
        <ProjectChip projectId={doc.def.settings?.projectId} issues={d.issues} readOnly={!canChange} onChange={(id) => apply(setWorkflowSettings(doc, { projectId: id }), 'project')} />
        <span data-badge="state" className={cx('rounded-box px-2 py-0.5 text-note font-medium', isPublished ? 'bg-ok-soft text-ok' : 'bg-sunk text-muted')}>{stateText}</span>
        <span data-badge="runs-as" className="hidden text-note text-muted xl:inline">Runs as {caps?.actor.id ?? '…'}</span>
        {!system && <LiveSwitch workflowId={workflowId} live={workflow.active} published={publishedId !== null} canChange={may('change')} onChanged={d.setWorkflow} />}
        {canChange && <span role="status" className="text-note text-muted">{SAVE[d.save]}</span>}
        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          {canChange && <><Button icon={Undo2} aria-label="Undo" disabled={d.history.past === 0} onClick={d.undo} /><Button icon={Redo2} aria-label="Redo" disabled={d.history.future === 0} onClick={d.redo} /></>}
          {canChange && <Act icon={Plus} label="Add step" aria-label="Add a step" title="Add a step (press /)" data-open-steps aria-pressed={showMenu} onClick={() => (showMenu ? closeMenu() : setMenu(true))} />}
          {canRun && <Act icon={Play} label="Test" aria-expanded={testing} onClick={() => setTesting(!testing)} />}
          {canChange && <Act icon={Rocket} label="Publish" tone="primary" busy={publishing} title={tests.cases?.length ? `Runs ${tests.cases.length} test${tests.cases.length === 1 ? '' : 's'} first; refused if one fails` : undefined} onClick={() => void publish()} />}
          <Act icon={History} label="History" onClick={() => setHistory(true)} />
          {canChange && <Act icon={Upload} label="Export" onClick={() => setExporting(true)} />}
          {canChange && (
            <>
              <Button icon={MoreHorizontal} aria-label="Workflow menu" popoverTarget="workflow-menu" />
              <Popover id="workflow-menu" label="Workflow menu" className="sm:w-48">
                {(close) => <>
                  <button type="button" data-open-clients onClick={() => { close(); setClients(true); }} className="flex w-full items-center gap-2 px-3 py-2 text-start text-body text-ink hover:bg-bubble"><Users aria-hidden className="size-4" />Clients</button>
                  <button type="button" data-delete-workflow onClick={() => { close(); setDeleting(true); }} className="flex w-full items-center gap-2 px-3 py-2 text-start text-body text-bad hover:bg-bad-soft"><Trash2 aria-hidden className="size-4" />Delete workflow</button>
                </>}
              </Popover>
            </>
          )}
          <Button icon={PanelRight} aria-label="Details panel" aria-pressed={showRight} onClick={() => setRight(!showRight)} />
        </div>
      </header>
      <div className="space-y-2 empty:hidden">
        {system && (
          <Notice tone="warn" title="ERZA runs this workflow itself" action={<Button icon={Copy} busy={forking} onClick={() => void editCopy()}>Edit a copy</Button>}>
            Changing it here would be undone the next time ERZA needs it, or would break the work that depends on it. You can read it, and make a personal copy to change; ERZA keeps running the original.
          </Notice>
        )}
        {!may('change') && !system && <Notice tone="neutral" title="You can look at this workflow but not change it">Ask {owner}, who owns it, to give you edit access.</Notice>}
        {d.saveError && <Notice tone="bad" title="The draft was not saved" onRetry={() => void d.flushNow()}>{d.saveError}</Notice>}
        {gate && <Notice tone="bad" title="Not published: a test failed" action={<Button onClick={() => void publish(true)}>Publish anyway</Button>}>{gate} Fix the workflow or the test, or publish anyway; that is recorded in the audit log.</Notice>}
        {held.data?.held && !approval && <Notice tone="warn" title={`Version ${held.data.held.number} waits for your approval`} action={<Button onClick={() => { const h = held.data!.held!; setApproval({ workflowId, versionId: h.versionId, number: h.number, hash: h.hash, lines: manifestLines(h.diff.added, nameOf) }); }}>Review and approve</Button>}>It is saved but not live; version {publishedNumber ?? 'none'} keeps running. It reaches more: {manifestLines(held.data.held.diff.added, nameOf).join(' ')}</Notice>}
        {refused && <Notice tone="bad" title={`Fix ${refused.length === 1 ? 'this error' : `these ${refused.length} errors`} before publishing`}>It is listed under Problems on the right.</Notice>}
      </div>
      <div className="relative flex min-h-0 flex-1 max-lg:flex-col">
        {showMenu && <StepMenu infos={registry.data.nodes} presets={tools?.presets} after={after} onPick={pick} onCancelAfter={() => setAfter(null)} onClose={() => closeMenu(true)} />}
        <Canvas sheetOpen={showRight} def={doc.def} positions={positions} infos={infos} issues={d.issues} node={nodeId} edge={edge} runs={run.nodes} notes={notes} readOnly={!canChange}
          onNode={select} onEdge={setEdge} onMove={(moved) => apply({ ...doc, layout: { ...doc.layout, nodes: { ...positions, ...moved } } }, `move:${Object.keys(moved).join(',')}`)}
          onConnect={tryConnect} onRemoveEdge={dropEdge} onRemoveNodes={dropNodes} onDuplicate={duplicate} onAddAfter={addFrom} onNotes={setNotes} onOpenNode={(id) => { select(id); setFull(true); }} onToggle={toggle} onRunTo={canRun && publishedId ? runTo : null} onRename={renameFocus} onAddAt={addAt} onInsert={insertOn} onChip={(id, tab) => { setAgentTab(tab); setFull(false); setRight(true); select(id); }}
          profileLabel={(id) => profiles?.profiles.find((p) => p.id === id)?.label ?? null} onUndo={d.undo} onRedo={d.redo}
          onTidy={() => apply({ ...doc, layout: { ...doc.layout, nodes: tidy(doc.def, SPACING, infos) } })}>
        {testing && (
          <div className="absolute start-3 bottom-16 z-10 max-h-[50%] w-[min(32rem,calc(100%-1.5rem))] overflow-y-auto rounded-panel shadow-pop sm:start-auto sm:end-3 sm:top-14 sm:bottom-auto sm:max-h-[calc(100%-16rem)]">
            <RunPanel def={doc.def} publishedNumber={publishedNumber} changed={!isPublished} canRun={canRun} canChange={canChange} tests={tests} workflowId={workflowId} detail={run.detail} changes={run.changes} runId={run.runId} error={run.error}
              upTo={upTo} onUpTo={setUpTo} onStart={(input) => void run.start(input, upTo ?? undefined)} onOpen={run.open} onCancel={() => void run.cancel()} handoffAt={Object.entries(run.nodes ?? {}).find(([id, r]) => r.state !== 'done' && r.state !== 'failed' && doc.def.nodes.find((n) => n.id === id)?.type === 'chat.handoff')?.[0] ?? null} onHandoff={(outcome) => void run.endHandoff(outcome)} onNode={(id) => select(id)} onSession={(sid) => { openSessionNext(projectId, sid); window.location.hash = `/sessions/${projectId}`; }} />
          </div>
        )}
        {d.conflict && (
          <div className="absolute inset-3 z-30 overflow-auto rounded-panel bg-ground shadow-pop"><ConflictView conflict={d.conflict} onTheirs={d.takeTheirs} onMine={d.keepMine} /></div>
        )}
        </Canvas>
        {showRight && (
          <aside aria-label="Properties and problems" className="relative z-20 max-h-[60%] shrink-0 space-y-6 overflow-y-auto rounded-t-panel border-t border-rule-strong bg-paper p-3 shadow-pop [&>section]:rounded-none! [&>section]:border-0! [&>section]:bg-transparent! [&>section]:shadow-none! lg:static lg:max-h-none lg:w-[22rem] lg:shrink-0 lg:rounded-none lg:border-s lg:border-t-0 lg:shadow-none">
            <div className="flex justify-end lg:hidden"><Button tone="quiet" icon={X} aria-label="Close the details panel" onClick={() => setRight(false)} /></div>
            <StepDetails offer={offer} onOffer={setOffer} workflowId={workflowId} agentTab={agentTab} onAgentTab={setAgentTab} onError={(id, v) => apply(setOnError(doc, id, v), `onerror:${id}`)} onExpects={(id, v) => apply(setExpects(doc, id, v), `expects:${id}`)} onDoneWhen={(id, v) => apply(setDoneWhen(doc, id, v), `donewhen:${id}`)} onRenameKey={(id, from, to) => apply({ ...doc, def: renameKey(doc.def, id, from, to) })} onSettings={(patch) => apply(setWorkflowSettings(doc, patch))} def={doc.def} infos={infos} issues={d.issues} node={node} edge={edge} readOnly={!canChange} run={runResult} full={full && !!node} canTest={canRun && publishedId !== null}
              personas={personas ? personas.personas.map((p) => ({ value: p.id, label: p.name })) : null}
              profiles={profiles ? agentOptions(profiles.profiles).map((o) => ({ value: o.value, label: o.row ?? o.label, disabled: o.disabled, group: o.older ? `${o.group} · older models` : o.group })) : null}
              tools={tools} {...(onConnect ? { onConnectApp: onConnect } : {})} onFull={setFull} onTest={() => setTesting(true)}
              onConfig={(id, config) => apply(setConfig(doc, id, config), `config:${id}`)} onRename={rename} onConnect={tryConnect} onRemoveEdge={dropEdge} onRemoveNode={(id) => dropNodes([id])} onStart={(type) => { const kind = info(type); if (kind) add(kind); }}
              onWhen={(i, src) => apply(setWhen(doc, i, src), `when:${i}`)} onAnswer={(_, interruptId, decision) => void run.answer(interruptId, decision)} />
            <ProblemList issues={d.issues} errors={errors} onPick={focusIssue} {...(onConnect ? { onConnect } : {})} />
          </aside>
        )}
      </div>
      <DeleteWorkflow workflow={deleting ? { id: workflowId, name: workflow.name } : null} onClose={() => setDeleting(false)} onDeleted={onBack} />
      <ApproveDialog pending={approval} onClose={() => setApproval(null)} onApproved={() => { setApproval(null); toast({ title: 'Approved and live' }); void d.reload(); void versions.reload(); void held.reload(); }} />
      <DeliveryDialog workflowId={workflowId} open={clients} onClose={() => setClients(false)} />
      <ExportDialog workflowId={workflowId} name={workflow.name} versions={(versions.data?.versions ?? []).map((v) => ({ id: v.id, number: v.number }))} current={publishedId} open={exporting} onClose={() => setExporting(false)} />
      <HistoryDialog workflowId={workflowId} open={history} current={publishedId} canChange={may('change') && !system} onClose={() => setHistory(false)} onRolledBack={() => { void d.reload(); }} />
    </div>
  );
}
