import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyEngineError } from '../../server/src/features/ladder/errors.ts';
import { Ladder, LadderState, type Tried } from '../../server/src/features/ladder/index.ts';
import type { ChatService } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { tempDir } from '../support/fixture.ts';

const chat = (id: string): ChatService => ({ id, complete: async () => '' });

function setup(env: Record<string, string> = {}, api: ChatService | null = chat('paid')) {
  const dir = tempDir('ladder');
  const config = loadConfig({ ACC_DATA_DIR: dir, ACC_LADDER_RETRY_DELAY_MS: '0', ACC_LADDER_API_ADAPTER: 'openai-compatible', ACC_LADDER_API_URL: 'https://api.example.com/v1', ACC_LADDER_API_MODEL: 'm', ...env });
  const audit: string[] = [];
  const state = new LadderState(new Store(dir));
  const ladder = new Ladder(config, state, (n) => audit.push(n.action), { local: () => chat('local'), api: () => api });
  return { ladder, audit, dir, state };
}

const refuse = (code: string): Tried<string> => ({ kind: 'refused', code, reason: `refused ${code}` });

describe('classifying engine errors', () => {
  it.each([
    ['The model stopped at its token limit, so its reply is incomplete.', 'overflow', 'escalate'],
    ['host answered 400: maximum context length is 8192 tokens', 'overflow', 'escalate'],
    ['api.x.com answered 429: slow down', 'rate-limit', 'retry'],
    ['api.x.com answered 401: invalid api key', 'auth', 'stop'],
    ['localhost could not be reached: ECONNREFUSED', 'unavailable', 'escalate'],
    ['something odd', 'other', 'escalate'],
  ])('%s', (message, kind, action) => {
    expect(classifyEngineError(message)).toEqual({ kind, action });
  });
});

describe('the escalation ladder', () => {
  it('gives the local rung its refusals, then skips a paid rung nobody approved', async () => {
    const { ladder } = setup();
    const rungs: string[] = [];
    const out = await ladder.climb('doc-draft', async ({ rung }) => { rungs.push(rung); return refuse('invented-path'); });
    expect(rungs).toEqual(['local', 'local']);
    expect(out).toMatchObject({ value: null, rung: null });
    expect(out.why).toContain('refused invented-path');
    expect(ladder.report().rungs[0]).toMatchObject({ rung: 'local', attempts: 2, accepted: 0, refusals: { 'invented-path': 2 } });
  });

  it('goes up only with an approval, hands over just the refusal reasons, audits the crossing and counts the reserve', async () => {
    const { ladder, audit } = setup();
    ladder.approve('doc-draft');
    const seen: { rung: string; refusals: string[] }[] = [];
    const out = await ladder.climb('doc-draft', async ({ rung, refusals }) => {
      seen.push({ rung, refusals });
      return rung === 'api' ? { kind: 'accepted', value: 'draft' } : refuse('rewrite-share');
    });
    expect(out).toEqual({ value: 'draft', rung: 'api', why: '' });
    expect(seen.at(-1)).toEqual({ rung: 'api', refusals: ['refused rewrite-share', 'refused rewrite-share'] });
    expect(audit).toEqual(['ladder paid rung approved', 'ladder crossed to a paid model']);
    const report = ladder.report();
    expect(report.rungs.find((r) => r.rung === 'api')).toMatchObject({ attempts: 1, accepted: 1, reservedUsd: 0.05, costPerAccepted: 0.05 });
    expect(report.rungs.find((r) => r.rung === 'local')?.costPerAccepted).toBeNull();
  });

  it('stops at the daily cap and refuses to approve what is not set up', async () => {
    const capped = setup({ ACC_LADDER_API_DAILY_USD: '0.05' });
    capped.ladder.approve('doc-draft');
    const go = () => capped.ladder.climb('doc-draft', async ({ rung }) => (rung === 'api' ? { kind: 'accepted', value: 'x' } : refuse('c')));
    expect((await go()).rung).toBe('api');
    expect((await go()).why).toContain('daily cap');
    expect(() => setup({}, null).ladder.approve('doc-draft')).toThrow(/not set up/);
  });

  it('retries a rate limit once, stops on an auth failure, and goes up on an overflow', async () => {
    const limited = setup({ ACC_LADDER_DOC_DRAFT: 'local' });
    let calls = 0;
    const out = await limited.ladder.climb('doc-draft', async () => { if (calls++ === 0) throw new Error('host answered 429'); return { kind: 'accepted', value: 'ok' }; });
    expect(out.value).toBe('ok');
    const auth = setup();
    auth.ladder.approve('doc-draft');
    const rungs: string[] = [];
    await auth.ladder.climb('doc-draft', async ({ rung }) => { rungs.push(rung); throw new Error('host answered 401'); });
    expect(rungs).toEqual(['local']);
    const big = setup();
    big.ladder.approve('doc-draft');
    const climbed: string[] = [];
    await big.ladder.climb('doc-draft', async ({ rung }) => { climbed.push(rung); throw new Error('maximum context length exceeded'); });
    expect(climbed).toEqual(['local', 'api']);
  });

  it('skips the cli rung with a reason, and rejects an unknown rung name', async () => {
    const { ladder } = setup({ ACC_LADDER_DOC_DRAFT: 'cli' });
    expect((await ladder.climb('doc-draft', async () => refuse('x'))).why).toMatch(/cli rung has no agent sessions/);
    expect(() => loadConfig({ ACC_DATA_DIR: '.', ACC_LADDER_DOC_DRAFT: 'local,moon' })).toThrow(/rungs from/);
  });

  it('keeps its approvals and tallies across a restart', () => {
    const { ladder, dir } = setup();
    ladder.approve('doc-draft');
    expect(fs.existsSync(path.join(dir, 'ladder.json'))).toBe(true);
    expect(new LadderState(new Store(dir)).approval('doc-draft')?.host).toBe('api.example.com');
  });
});
