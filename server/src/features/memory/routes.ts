import { Hono } from 'hono';
import { MEMORY_KINDS, type MemoryKind, type MemoryKitResponse, type MemoryProposal, type MemoryResponse, type TextCheckResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { isoDay } from '../../shared/time.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { scanText, stripHidden } from '../../shared/scan.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { basisOf } from './basis.ts';
import { proposeFromCommandLine } from './offer.ts';
import { importRoutes } from './importRoutes.ts';
import type { MemoryImporter } from './importer.ts';
import { readKit, writeDecision } from './kit.ts';
import type { ProposalQueue } from './proposals.ts';
import type { MemoryProposer } from './proposer.ts';
import type { MemoryStore } from './store.ts';

// personaNote: keeps the text as the persona's own note; the persona feature checks learning, the cap and the text.
export function memoryRoutes({ config, memory, queue, proposer, importer, registry, chatCloud = () => null, audit = () => {}, personaNote }: {
  config: Config; memory: MemoryStore; queue: ProposalQueue; proposer: MemoryProposer; importer: MemoryImporter; registry: ProjectRegistry; chatCloud?: () => string | null; audit?: Audit;
  personaNote?: (personaId: string, text: string, proposalId: string) => void;
}): Hono {
  const app = new Hono();
  app.route('/', importRoutes({ config, importer }));
  // Ids and kinds only: what a person remembers never reaches the log.
  const note = (action: string, outcome: string, entry?: { id: string; kind: string; projectId: string | null }, from?: string) => audit({
    actor: 'person', area: 'memory', action, outcome,
    ...(entry ? { detail: `${entry.kind} ${entry.id}${from ? ` from proposal ${from}` : ''}`, ...(entry.projectId ? { projectId: entry.projectId } : {}) } : {}),
  });
  const state = (): MemoryResponse => ({
    ...memory.settings(), dir: memory.dir, identityPath: memory.identityPath(), identity: memory.identity(), entries: memory.current(), history: memory.history(),
    proposed: queue.list(), rejected: queue.rejected.count(), proposing: proposer.proposing(), usage: memory.usage(), proposals: config.memoryProposals, chatCloud: chatCloud(),
    budget: { identityChars: config.memoryIdentityChars, contextChars: config.memoryContextChars, entryChars: config.memoryEntryChars },
  });
  // undefined leaves the scope as it is; null means every project.
  const scope = (v: unknown) => (v === undefined ? undefined : v === null ? null : registry.require(String(v)).id);
  // A proposal from a project that has since been removed is offered for every project.
  const accept = (p: MemoryProposal, edit: Record<string, unknown> = {}) => {
    const entry = memory.add({
      source: { kind: 'session', ref: p.sessionId }, basis: basisOf(p), trust: p.source === 'rule' ? 'stated' : p.source === 'import' ? 'evidence' : 'model-written',
      supersedes: Array.isArray(edit.supersedes) ? edit.supersedes.map(String) : p.supersedes,
      text: edit.text ?? p.text, kind: edit.kind ?? p.kind, why: edit.why ?? p.why, alternative: edit.alternative ?? p.alternative,
      projectId: edit.projectId !== undefined ? scope(edit.projectId) ?? null : p.projectId && registry.get(p.projectId) ? p.projectId : null,
    });
    queue.remove(p.id);
    note('proposal accepted', 'accepted', entry, p.id);
  };

  app.get('/api/memory', (c) => c.json(state()));
  app.put('/api/memory/cloud-proposals', async (c) => { memory.setCloudProposals((await readBody(c)).on); note(memory.settings().cloudProposals ? 'cloud proposals on' : 'cloud proposals off', 'saved'); return c.json(state()); });
  app.put('/api/memory/paused', async (c) => { memory.setPaused((await readBody(c)).paused); note('memory paused', 'saved'); return c.json(state()); });
  app.put('/api/memory/projects/:id/excluded', async (c) => {
    const id = c.req.param('id');
    const { excluded } = await readBody(c);
    memory.setExcluded(excluded === true ? registry.require(id).id : id, excluded);
    note('project exclusion', 'saved');
    return c.json(state());
  });
  // Warns about what the person is typing before it is saved; their own words are never refused.
  app.post('/api/memory/check', async (c) => {
    const { text } = await readBody(c);
    if (typeof text !== 'string') throw new HttpError('text must be a string.');
    return c.json({ findings: scanText(text, config), clean: stripHidden(text).text } satisfies TextCheckResponse);
  });
  app.put('/api/memory/identity', async (c) => { memory.saveIdentity((await readBody(c)).identity); note('profile saved', 'saved'); return c.json(state()); });
  app.post('/api/memory/entries', async (c) => {
    const b = await readBody(c);
    note('entry added', 'added', memory.add({ text: b.text, kind: b.kind, why: b.why, alternative: b.alternative, projectId: scope(b.projectId) ?? null }));
    return c.json(state(), 201);
  });
  app.patch('/api/memory/entries/:id', async (c) => {
    const b = await readBody(c);
    note('entry edited', 'edited', memory.update(c.req.param('id'), { text: b.text, kind: b.kind, why: b.why, alternative: b.alternative, projectId: scope(b.projectId) }));
    return c.json(state());
  });
  app.delete('/api/memory/entries/:id', (c) => {
    const entry = memory.list().find((e) => e.id === c.req.param('id'));
    memory.remove(c.req.param('id'));
    note('entry removed', 'removed', entry ?? { id: c.req.param('id'), kind: 'entry', projectId: null });
    return c.json(state());
  });

  app.post('/api/memory/proposed', async (c) => {
    const b = await readBody(c);
    if (typeof b.text !== 'string') throw new HttpError('text must be a string.');
    const kind = b.kind === undefined ? 'fact' : b.kind;
    if (!(MEMORY_KINDS as readonly unknown[]).includes(kind)) throw new HttpError(`kind must be one of ${MEMORY_KINDS.join(', ')}.`);
    const result = proposeFromCommandLine({ config, memory, queue }, { text: b.text, kind: kind as MemoryKind, projectId: scope(b.projectId) ?? null });
    note('proposal added', result);
    return c.json({ result, ...state() }, result === 'proposed' ? 201 : 200);
  });
  app.post('/api/memory/proposed/:id/accept', async (c) => {
    const p = queue.require(c.req.param('id'));
    const { persona, ...edit } = await readBody(c);
    if (persona !== true) { accept(p, edit); return c.json(state()); }
    if (!p.personaId || !personaNote) throw new HttpError('This one can only be kept as a general memory.', 409);
    const text = typeof edit.text === 'string' ? edit.text : p.text;
    personaNote(p.personaId, text, p.id);
    queue.remove(p.id);
    audit({ actor: 'person', area: 'memory', action: 'proposal kept for a persona', outcome: 'accepted', detail: `${p.kind} proposal ${p.id} for persona ${p.personaId}` });
    return c.json(state());
  });
  app.post('/api/memory/proposed/:id/reject', (c) => {
    const p = queue.require(c.req.param('id'));
    queue.reject(p);
    note('proposal rejected', 'rejected', p);
    return c.json(state());
  });
  app.delete('/api/memory/rejected', (c) => { note('rejections cleared', `${queue.rejected.clear()} cleared`); return c.json(state()); });
  // Optionally one session's: the notice in a session accepts only what that session found.
  app.post('/api/memory/proposed/accept-all', async (c) => {
    const { sessionId } = await readBody(c);
    for (const p of queue.list().filter((p) => (sessionId === undefined || p.sessionId === sessionId) && !p.supersedes?.length)) accept(p);
    return c.json(state());
  });

  app.get('/api/memory/kit/:projectId', (c) => c.json(readKit(registry.require(c.req.param('projectId')).path, config) satisfies MemoryKitResponse));
  app.post('/api/memory/kit/:projectId/decisions', async (c) => {
    const p = registry.require(c.req.param('projectId'));
    const written = writeDecision(p.path, await readBody(c), isoDay());
    audit({ actor: 'person', area: 'memory', action: 'kit decision written', outcome: 'written', projectId: p.id, detail: written.path });
    return c.json({ ...written, kit: readKit(p.path, config) }, 201);
  });
  return app;
}
