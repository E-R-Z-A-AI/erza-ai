import { randomUUID } from 'node:crypto';
import type { BoardActor, BoardCard } from '../../../../../contracts/board.ts';
import type { ExchangeFormat, ImportConfirm, ImportPreview, Mapping } from '../../../../../contracts/exchange.ts';
import type { Audit } from '../../../shared/audit.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import type { BoardConfig } from '../../../shared/config/board.ts';
import { HttpError } from '../../../shared/http.ts';
import type { WorkExchangePort } from '../../board/index.ts';
import type { AgileDb } from '../db.ts';
import type { EstimateStore } from '../estimate/store.ts';
import { cleanText } from './clean.ts';
import { readCsv } from './csv.ts';
import { buildExport, type Exported } from './export.ts';
import { DEFAULT_MAPPING, effective, lookup, parseMapping } from './mapping.ts';
import { planImport, type Plan } from './preview.ts';
import { fromCsv, fromJson } from './source.ts';
import type { ExchangeStore } from './store.ts';

export type ExchangeConfig = AgileConfig & BoardConfig;
export interface ExchangeDeps {
  board: WorkExchangePort; db: AgileDb; store: ExchangeStore; estimates: EstimateStore; config: ExchangeConfig; audit: Audit;
  project: (projectId: string) => { name: string; prefix: string };
}

const PERSON: BoardActor = { kind: 'person' };
const stale = () => new HttpError('This preview has expired or was already used. Preview the file again.', 404);

export class ExchangeService {
  private readonly d: ExchangeDeps;
  constructor(d: ExchangeDeps) { this.d = d; }

  purge(): Promise<void> { return this.d.store.purge(new Date().toISOString()); }

  async mappings(projectId: string): Promise<{ mappings: Mapping[]; defaults: Mapping }> {
    return { mappings: await this.d.store.mappings(projectId), defaults: DEFAULT_MAPPING };
  }

  async saveMapping(projectId: string, raw: unknown): Promise<Mapping> {
    const mapping = parseMapping(raw, this.d.config);
    if (!(await this.d.store.putMapping(projectId, mapping, this.d.config.agileImportMappingsMax))) throw new HttpError(`A project keeps at most ${this.d.config.agileImportMappingsMax} mappings; replace one instead.`, 409);
    this.d.audit({ actor: 'person', area: 'agile', action: 'import mapping saved', projectId, detail: `mapping "${mapping.name}"`, outcome: 'saved' });
    return mapping;
  }

  async preview(projectId: string, input: { format: ExchangeFormat; text: string; mapping?: unknown; mappingName?: string }): Promise<ImportPreview> {
    const { config: cfg } = this.d;
    await this.purge();
    const saved = input.mappingName ? (await this.d.store.mappings(projectId)).find((m) => m.name === input.mappingName) : undefined;
    if (input.mappingName && !saved) throw new HttpError('No saved mapping has that name.', 404);
    const mapping = effective(input.mapping === undefined ? saved : parseMapping(input.mapping, cfg));
    const parsed = input.format === 'csv' ? readCsv(input.text, cfg.agileImportMaxRows) : null;
    const rows = parsed ? fromCsv(parsed, mapping) : fromJson(input.text, cfg.agileImportMaxRows);
    const cards = await this.d.board.list(projectId);
    const byId = new Map(cards.map((c) => [c.id, c]));
    const externals = new Map<string, { cardId: string; number: number; title: string; description: string; priority: BoardCard['priority']; labels: string[] }>();
    for (const [extId, e] of await this.d.store.externals(projectId)) {
      const c = byId.get(e.cardId);
      if (c) externals.set(extId, { cardId: c.id, number: c.number, title: c.title, description: c.description, priority: c.priority, labels: c.labels });
    }
    const planned = planImport(rows, mapping, cfg, { held: cards.length, byNumber: new Map(cards.map((c) => [c.number, { id: c.id }])), byExternal: externals }, this.d.board.validate);
    const id = randomUUID();
    const now = Date.now();
    const expiresAt = new Date(now + cfg.agileImportPreviewMinutes * 60_000).toISOString();
    await this.d.store.savePreview(id, projectId, JSON.stringify(planned.plan), new Date(now).toISOString(), expiresAt);
    const { plan } = planned;
    this.d.audit({ actor: 'person', area: 'agile', action: 'import previewed', projectId, detail: `${input.format}: ${rows.length} rows, ${plan.work.length + plan.epics.length} accepted, ${planned.skipped.length} skipped`, outcome: 'previewed' });
    return {
      id, format: input.format, rows: rows.length, accepted: plan.work.length + plan.epics.length, skipped: planned.skipped, warnings: planned.warnings,
      cards: plan.work.map((c) => c.card), epics: plan.epics.map((c) => c.card), asReview: planned.asReview, truncated: planned.truncated,
      duplicates: planned.duplicates, mapping, expiresAt,
      columns: (parsed?.header ?? []).slice(0, cfg.agileImportMappingEntries).map((h) => cleanText(h, cfg.boardLabelChars, false).text),
      unmappedStatus: [...new Set(rows.map((r) => r.status.trim()).filter((v) => v && lookup(mapping.status, v) === undefined).map((v) => cleanText(v, cfg.boardLabelChars, false).text))].slice(0, cfg.agileImportMappingEntries),
    };
  }

  async confirm(projectId: string, previewId: string, update: readonly string[]): Promise<ImportConfirm> {
    const { board, db: agileDb, store } = this.d;
    await this.purge();
    await board.guard(projectId);
    await board.open();
    const db = await agileDb.open();
    const warnings: string[] = [];
    const now = new Date().toISOString();
    let last: { id: string; status: BoardCard['status'] } | null = null;
    const plan = await db.transaction(async (tx): Promise<Plan> => {
      const json = await store.takePreview(tx, previewId, projectId, now);
      if (!json) throw stale();
      const p = JSON.parse(json) as Plan;
      const wanted = [...p.epics, ...p.work].flatMap((c) => (c.external ? [c.external.id] : []));
      if (wanted.length) {
        const clash = await tx.query<{ ext_id: string }>('SELECT e.ext_id FROM agile_external e JOIN board_card c ON c.id = e.card_id WHERE e.project_id = $1 AND e.ext_id = ANY($2::text[])', [projectId, wanted]);
        if (clash.length) throw new HttpError('Some of these items were imported since the preview. Preview the file again.', 409);
      }
      const ids = new Map<string, string>();
      for (const pc of [...p.epics, ...p.work]) {
        const card = await board.insert(tx, projectId, { ...pc.card, ...(pc.parentKey ? { parentId: ids.get(pc.parentKey) } : {}), ...(pc.blockedIds.length ? { blockedBy: pc.blockedIds } : {}) }, PERSON);
        if (pc.key) ids.set(pc.key, card.id);
        await board.noteImport(tx, card.id, PERSON, card.status);
        if (pc.external) await store.link(tx, projectId, card.id, pc.external);
        if (pc.estimateUsd !== null) await store.estimate(tx, projectId, card.id, pc.estimateUsd, now);
        last = { id: card.id, status: card.status };
      }
      for (const pc of [...p.epics, ...p.work]) {
        const keys = pc.blockedKeys.filter((k) => ids.has(k));
        if (!keys.length || !pc.key) continue;
        const skipped = await board.linkBlockers(tx, projectId, ids.get(pc.key)!, keys.map((k) => ids.get(k)!));
        if (skipped.length) warnings.push(`${skipped.length} blocker(s) of "${pc.card.title}" were refused by the dependency rules.`);
      }
      return p;
    });
    if (last) { const { id, status } = last; await board.announce(projectId, id, status); }
    let updated = 0;
    for (const u of plan.updates.filter((x) => update.includes(x.externalId))) {
      try {
        if (await board.editFields(projectId, u.cardId, u.patch, PERSON)) updated++;
      } catch (e) {
        if (e instanceof HttpError) warnings.push(`Card ${u.externalId} was not updated: ${e.message}`); else throw e;
      }
    }
    this.d.audit({ actor: 'person', area: 'agile', action: 'imported', projectId, detail: `${plan.work.length} cards, ${plan.epics.length} epics, ${updated} updated`, outcome: 'imported' });
    return { created: plan.work.length, epics: plan.epics.length, updated, warnings };
  }

  async export(projectId: string, format: ExchangeFormat, withComments: boolean): Promise<Exported> {
    const { board, store, estimates, config: cfg } = this.d;
    const cards = await board.list(projectId);
    const comments = withComments && cfg.agileExportComments ? await this.commentsOf(cards) : null;
    const out = buildExport(format, {
      project: this.d.project(projectId), items: cards, estimates: await estimates.forProject(projectId), comments, now: new Date().toISOString(),
      externals: await store.externalsOf(cards.map((c) => c.id)),
    });
    this.d.audit({ actor: 'person', area: 'agile', action: 'exported', projectId, detail: `${format}: ${out.count} items${comments ? ', with comments' : ''}`, outcome: 'exported' });
    return out;
  }

  private async commentsOf(cards: BoardCard[]): Promise<Map<string, { at: string; text: string }[]>> {
    const out = new Map<string, { at: string; text: string }[]>();
    for (const c of cards) {
      const found: { at: string; text: string }[] = [];
      let after: string | null = null;
      do {
        const page = await this.d.board.comments(c.id, after, this.d.config.boardActivityPage);
        for (const a of page.items) if (a.kind === 'comment' && a.text) found.push({ at: a.at, text: a.text });
        after = page.next;
      } while (after && found.length < this.d.config.boardCommentsMax);
      if (found.length) out.set(c.id, found.slice(0, this.d.config.boardCommentsMax));
    }
    return out;
  }
}
