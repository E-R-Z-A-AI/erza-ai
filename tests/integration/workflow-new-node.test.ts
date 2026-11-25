import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.doUnmock('../../server/src/features/workflows/nodes/data/index.ts'); vi.resetModules(); });

describe('a new node type, end to end', () => {
  it('registered by one line in its family list, it validates, appears in the palette data, runs in the engine and is not exported', async () => {
    const { z } = await import('zod');
    const { ExpressionSchema } = await import('../../contracts/workflows.ts');
    const { defineSpec, stateKey, through } = await import('../../server/src/features/workflows/nodes/shared.ts');
    const { straight, cel, text } = await import('../../server/src/features/workflows/nodes/sample.ts');
    const { cfg } = await import('../../server/src/features/workflows/engine/steps.ts');

    const shout = {
      spec: defineSpec({
        type: 'data.shout', category: 'data', config: z.strictObject({ key: stateKey, value: ExpressionSchema }), ports: () => through, writes: (c) => [c.key],
        help: { summary: 'Keeps the value of an expression in capitals.', example: 'state.title in capitals.' },
      }),
      step: { idempotent: true, run: (ctx: { node: never; evaluate: (e: unknown) => unknown }) => { const c = cfg<{ key: string; value: unknown }>(ctx.node); return { port: 'next', writes: { [c.key]: String(ctx.evaluate(c.value)).toUpperCase() } }; } },
      sample: { definition: straight({ id: 'loud', type: 'data.shout', config: { key: 'out', value: cel('"quiet"') } }, { out: text() }), input: {}, expect: { status: 'finished' as const, state: { out: 'QUIET' } } },
      traits: { needs: [], exportable: false as const, reason: 'a sample node' },
    };
    vi.doMock('../../server/src/features/workflows/nodes/data/index.ts', async (original) => ({ MODULES: [...(await original<{ MODULES: unknown[] }>()).MODULES, shout] }));
    vi.resetModules();

    const { nodeInfo, NODE_SPECS } = await import('../../server/src/features/workflows/registry.ts');
    const family = (await import('../../server/src/features/workflows/nodes/data/index.ts')).MODULES.map((m) => (m as { spec: { type: string } }).spec.type);
    const types = NODE_SPECS.map((s) => s.type);
    expect(family.at(-1)).toBe('data.shout');
    expect(types.indexOf('data.shout')).toBe(types.indexOf(family.at(-2)!) + 1);
    const info = nodeInfo().find((n) => n.type === 'data.shout')!;
    expect(info).toMatchObject({ category: 'data', ports: { in: ['in'], out: ['next'] } });
    expect(Object.keys((info.config as { properties: object }).properties)).toEqual(['key', 'value']);

    const { validateWorkflow } = await import('../../server/src/features/workflows/validate.ts');
    const { celLanguage } = await import('../../server/src/features/workflows/expression/cel.ts');
    const lang = celLanguage(2_000);
    expect(validateWorkflow(shout.sample.definition, lang).issues.filter((i) => i.level === 'error')).toEqual([]);
    const bad = structuredClone(shout.sample.definition);
    bad.nodes.find((n) => n.id === 'loud')!.config = { key: 'Out', value: 1 };
    expect(validateWorkflow(bad, lang).issues.filter((i) => i.level === 'error').length).toBeGreaterThan(0);

    const { dynamicWorld } = await import('../support/dynamic-world.ts');
    const w = await dynamicWorld();
    try {
      const done = await w.until(await w.run(w.publish(shout.sample.definition)), 'finished');
      expect(done.values).toEqual({ out: 'QUIET' });
    } finally { await w.close(); }

    const { notShippedReason } = await import('../../server/src/features/workflows/nodes/export.ts');
    expect(notShippedReason('data.shout')).toBe('a sample node');
  });
});
