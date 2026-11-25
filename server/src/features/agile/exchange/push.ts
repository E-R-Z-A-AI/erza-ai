import { randomUUID } from 'node:crypto';
import type { PushRequest, PushResult } from '../../../../../contracts/exchange.ts';
import type { Audit } from '../../../shared/audit.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import type { BoardConfig } from '../../../shared/config/board.ts';
import { HttpError } from '../../../shared/http.ts';
import { ConnectionProblem, RISK_TEXT as RISK, type ServiceCalls } from '../../connections/index.ts';

export type PushCalls = Pick<ServiceCalls, 'describe' | 'execute'>;
export interface PushDeps { calls: PushCalls | undefined; config: Pick<AgileConfig, 'agileImportPreviewMinutes' | 'agileImportMaxRows'> & Pick<BoardConfig, 'boardTitleChars' | 'boardDescriptionChars'>; audit: Audit }
export interface PushBody { connectionId: string; service: string; action: string; idParam: string; valueParam: string; items: { externalId: string; value: string }[] }

interface Pending { projectId: string; body: PushBody; expiresAt: number }
const PARAM = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const text = (v: unknown, what: string, max: number) => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new HttpError(`${what} is required, at most ${max} characters.`); return v.trim(); };

const refuse = <T>(work: () => T): T => { try { return work(); } catch (e) { throw e instanceof ConnectionProblem ? new HttpError(e.message) : e; } };

// A push to an outside service is an external-tier action: it is asked, then waits for the person's answer; nothing is sent before it.
export class ConnectorPush {
  private readonly d: PushDeps;
  private readonly pending = new Map<string, Pending>();
  constructor(d: PushDeps) { this.d = d; }

  request(projectId: string, raw: Record<string, unknown>): PushRequest {
    const calls = this.d.calls;
    if (!calls) throw new HttpError('Connectors are not available on this instance.', 404);
    const { boardTitleChars: max, boardDescriptionChars: valueMax } = this.d.config;
    const idParam = text(raw.idParam, 'idParam', max);
    const valueParam = text(raw.valueParam, 'valueParam', max);
    if (!PARAM.test(idParam) || !PARAM.test(valueParam) || idParam === valueParam) throw new HttpError('idParam and valueParam must be two different plain names.');
    if (!Array.isArray(raw.items) || !raw.items.length || raw.items.length > this.d.config.agileImportMaxRows) throw new HttpError(`items must hold 1 to ${this.d.config.agileImportMaxRows} entries.`);
    const items = raw.items.map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      return { externalId: text(o.externalId, 'externalId', max), value: typeof o.value === 'string' ? o.value.slice(0, valueMax) : '' };
    });
    const body: PushBody = { connectionId: text(raw.connectionId, 'connectionId', max), service: text(raw.service, 'service', max), action: text(raw.action, 'action', max), idParam, valueParam, items };
    const prepared = refuse(() => calls.describe(body.connectionId, body.service, body.action, { [idParam]: items[0].externalId, [valueParam]: items[0].value }));
    const id = randomUUID();
    const expiresAt = Date.now() + this.d.config.agileImportPreviewMinutes * 60_000;
    this.pending.set(id, { projectId, body, expiresAt });
    const risk = prepared.risky ? ` This action can ${RISK[prepared.risky]}.` : '';
    this.d.audit({ actor: 'person', area: 'agile', action: 'push requested', projectId, detail: `${items.length} items to ${prepared.service} (${prepared.title})`, outcome: 'asked' });
    return { id, tier: 'external', count: items.length, service: prepared.service, action: prepared.title, expiresAt: new Date(expiresAt).toISOString(), summary: `Send ${items.length} item(s) to ${prepared.service} (${prepared.title}).${risk}` };
  }

  async answer(projectId: string, id: string, approve: boolean): Promise<PushResult> {
    const calls = this.d.calls;
    const p = this.pending.get(id);
    this.pending.delete(id);
    if (!calls || !p || p.projectId !== projectId || p.expiresAt < Date.now()) throw new HttpError('This push request has expired or was already answered. Ask again.', 404);
    if (!approve) {
      this.d.audit({ actor: 'person', area: 'agile', action: 'push declined', projectId, detail: `${p.body.items.length} items`, outcome: 'declined' });
      return { pushed: 0, failed: 0 };
    }
    let pushed = 0;
    let failed = 0;
    for (const item of p.body.items) {
      try {
        const out = await calls.execute(p.body.connectionId, p.body.service, p.body.action, { [p.body.idParam]: item.externalId, [p.body.valueParam]: item.value });
        if (out.failure) failed++; else pushed++;
      } catch { failed++; }
    }
    this.d.audit({ actor: 'person', area: 'agile', action: 'pushed', projectId, detail: `${pushed} sent, ${failed} failed`, outcome: failed ? 'partial' : 'pushed' });
    return { pushed, failed };
  }
}
