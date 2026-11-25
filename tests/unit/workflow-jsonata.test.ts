import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { jsonataLanguage } from '../../server/src/features/workflows/expression/jsonata/language.ts';
import { createTransformPool } from '../../server/src/features/workflows/expression/jsonata/pool.ts';
import { TransformError } from '../../server/src/features/workflows/expression/port.ts';
import { renderNodeAsync, renderNode, NO_JSONATA } from '../../server/src/features/workflows/engine/templates.ts';
import { runnerSources } from '../../server/src/features/workflows/standalone/files.ts';
import { tempDir } from '../support/fixture.ts';
import { TRANSFORM_LIMITS, transformLang } from '../support/transform-lang.ts';

const lang = transformLang();
const t = lang.transform!;
afterAll(() => lang.close());

const run = async (src: string, input: unknown = {}, signal?: AbortSignal) => {
  const c = t.compile(src);
  if (!c.ok) throw new TransformError('denied', c.error);
  return c.compiled.evaluate(input, signal);
};
const failure = (p: Promise<unknown>) => p.then(() => 'ok', (e: TransformError) => e.failure);

describe('the JSONata adapter (AC-9)', () => {
  it('compiles valid source and refuses syntax errors, denied and unknown functions; local names are fine', async () => {
    expect(await run('$sum(orders.total)', { orders: [{ total: 2 }, { total: 3 }] })).toBe(5);
    expect(t.compile('orders[')).toMatchObject({ ok: false });
    for (const src of ['$eval("1")', '$random()', '$shuffle([1,2])', '$notAFunction()', '($f := $eval; $f("1"))', '$.constructor', '$$.__proto__']) expect(t.compile(src).ok, src).toBe(false);
    expect(await run('($double := function($x) { $x * 2 }; $map([1, 2], function($v) { $double($v) }))')).toEqual([2, 4]);
    expect(t.compile('state.orders[total > 1].id').ok && (t.compile('state.orders[total > 1].id') as { compiled: { reads: string[] } }).compiled.reads).toEqual(['state.orders']);
  });

  it('the exported runner ships no JSONata, transform or file-store code (AC-18)', () => {
    expect(runnerSources().filter((f) => /jsonata|nodes\/data\/transform|nodes\/file\/(extract|convert|read|write)\//.test(f))).toEqual([]);
  });

  it('a source over the length cap is refused before parsing', () => {
    expect(t.compile(`"${'x'.repeat(TRANSFORM_LIMITS.chars)}"`)).toMatchObject({ ok: false, error: expect.stringContaining('at most') });
  });
});

describe('JSONata abuse (AC-14)', () => {
  it('runaway CPU, deep recursion and a catastrophic regex are stopped; the server lives and the next job runs', async () => {
    expect(['timeout', 'memory', 'runtime']).toContain(await failure(run('$reduce([1..9000000], function($a, $i) { $a + $i }, 0)')));
    expect(['runtime', 'timeout']).toContain(await failure(run('($f := function($n) { $f($n + 1) }; $f(0))')));
    const t0 = Date.now();
    expect(await failure(run(`$match("${'a'.repeat(40)}!", /^(a+)+$/)`))).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(TRANSFORM_LIMITS.killMs + 2_000);
    expect(await run('1 + 1')).toBe(2);
  }, 60_000);

  it('a huge allocation kills the child, not the server', async () => {
    expect(['memory', 'crashed', 'runtime']).toContain(await failure(run('$pad("x", 400000000)')));
    expect(['memory', 'crashed', 'runtime', 'timeout']).toContain(await failure(run('$map([1..1000000], function($v) { $string($v) & "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" })')));
    expect(await run('"alive"')).toBe('alive');
  }, 60_000);

  it('input and output over their caps are refused; the input is never sent', async () => {
    expect(await failure(run('$', { s: 'x'.repeat(TRANSFORM_LIMITS.inputBytes) }))).toBe('input-size');
    expect(await failure(run('$pad("", 300000, "y")'))).toBe('output-size');
  });

  it('host objects stay out of reach and the child has no environment or file access', async () => {
    for (const src of ['$.constructor.name', '$string($)']) expect(await run(src, { a: 1 }).catch((e) => e.failure)).not.toMatch(/function|process/);
    expect(t.compile('process').ok && await run('process')).toBeNull();
    expect(t.compile('require').ok && await run('require')).toBeNull();
    expect(t.compile('globalThis').ok && await run('globalThis')).toBeNull();
  });

  it('data never becomes source: a value holding JSONata text stays a value, and a jsonata template in a rendered value is not run again', async () => {
    const hostile = '"} or $eval("1") or {"';
    expect(await run('$[name = n]', [{ name: hostile, n: hostile }])).toEqual({ name: hostile, n: hostile });
    const node = { id: 'x', type: 'notify', config: { message: 'Got {{ jsonata: $.inputs.text }}' } };
    const out = await renderNodeAsync(node, () => { throw new Error('no CEL here'); }, t, { state: {}, inputs: { text: '{{ jsonata: $eval("1") }}' } });
    expect((out.config as { message: string }).message).toBe('Got {{ jsonata: $eval("1") }}');
  });

  it('a JSONata template over ACC_WORKFLOW_TEMPLATE_CHARS fails the step, and the sync renderer refuses JSONata', async () => {
    const node = { id: 'x', type: 'notify', config: { message: '{{ jsonata: $pad("", 500, "z") }}' } };
    await expect(renderNodeAsync(node, () => null, t, { state: {}, inputs: {} }, 100)).rejects.toThrow('ACC_WORKFLOW_TEMPLATE_CHARS');
    await expect(renderNodeAsync(node, () => null, undefined, { state: {}, inputs: {} })).rejects.toThrow(NO_JSONATA);
    expect(() => renderNode(node, (x) => { if (x.lang === 'jsonata') throw new Error(NO_JSONATA); return null; })).toThrow(NO_JSONATA);
  });
});

describe('JSONata fails closed (AC-15)', () => {
  const write = (body: string) => { const dir = tempDir('jsonata-entry'); const entry = path.join(dir, 'child.mjs'); fs.writeFileSync(entry, body); return entry; };
  const withEntry = async (body: string | null, work: (l: ReturnType<typeof jsonataLanguage>) => Promise<void>, sandbox = () => true) => {
    const pool = createTransformPool({ processes: 1, memoryMb: 64, queue: 0, entry: body === null ? path.join(tempDir('none'), 'missing.mjs') : write(body), sandbox });
    const l = jsonataLanguage(TRANSFORM_LIMITS, pool, 10);
    try { await work(l); } finally { await l.close(); }
  };
  const go = (l: ReturnType<typeof jsonataLanguage>, signal?: AbortSignal) => { const c = l.compile('1'); if (!c.ok) throw new Error(c.error); return failure(c.compiled.evaluate({}, signal)); };

  it('a child that dies mid-job, never starts, or answers with a wrong id or shape is crashed', async () => {
    await withEntry('process.on("message", () => process.exit(1));', async (l) => expect(await go(l)).toBe('crashed'));
    await withEntry(null, async (l) => expect(await go(l)).toBe('crashed'));
    await withEntry('process.on("message", (m) => process.send({ id: m.id + 1, ok: true, value: 1 }));', async (l) => expect(await go(l)).toBe('crashed'));
    await withEntry('process.on("message", (m) => process.send({ id: m.id, ok: true }));', async (l) => expect(await go(l)).toBe('crashed'));
    await withEntry('process.on("message", (m) => process.send({ id: m.id, ok: false, failure: "made-up", message: "x" }));', async (l) => expect(await go(l)).toBe('crashed'));
  }, 30_000);

  it('the kill time holds when the child never answers, an abort kills it, a full queue is busy, and no sandbox means no run', async () => {
    await withEntry('process.on("message", () => { for (;;) {} });', async (l) => expect(await go(l)).toBe('timeout'));
    await withEntry('process.on("message", () => {});', async (l) => {
      const ctl = new AbortController();
      const first = go(l, ctl.signal);
      expect(await go(l)).toBe('busy');
      ctl.abort();
      expect(await first).toBe('timeout');
    });
    await withEntry('', async (l) => expect(await go(l)).toBe('sandbox'), () => false);
  }, 30_000);
});
