import { describe, expect, it } from 'vitest';
import type { DataRef, ExprScope } from '../../server/src/features/external-import/expression/emit.ts';
import { asCel, asText, translateValue, type Compile } from '../../server/src/features/external-import/expression/translate.ts';
import { ImportRefusal } from '../../server/src/features/external-import/source/schema.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { celLibrary } from '../../server/src/features/workflows/expression/cel-functions.ts';

const library = celLibrary({ valueChars: 10_000, listItems: 1_000, regexChars: 200, regexStates: 500, jsonDepth: 20 });
const lang = celLanguage(2_000, library);
const compile: Compile = (src) => { const r = lang.compile(src); return r.ok ? { ok: true } : { ok: false, error: r.error }; };
const steps: Record<string, DataRef> = { Fetch: { path: 'state.fetch.body' }, Agent: { path: 'state.agent', alias: { output: '' } } };
const scope = (current: DataRef = { path: 'state.prev' }): ExprScope => ({ current: () => current, named: (n) => steps[n] ?? { problem: `there is no step "${n}"` } });
const limits = { chars: 2_000, depth: 24 };
const cel = (raw: string, s = scope()) => { const t = translateValue(raw, s, limits, compile); if (t.kind === 'fail') throw new Error(t.reason); return asCel(t); };
const fails = (raw: string, s = scope()) => { const t = translateValue(raw, s, limits, compile); return t.kind === 'fail' ? t.reason : null; };

describe('expressions from another automation tool', () => {
  it('translates the common reads and operators to CEL', () => {
    expect(cel('={{ $json.a.b }}')).toBe('state.prev.a.b');
    expect(cel("={{ $('Fetch').item.json.x }}")).toBe('state.fetch.body.x');
    expect(cel('={{ $node["Fetch"].json.x }}')).toBe('state.fetch.body.x');
    expect(cel("={{ $('Fetch').first().json.x }}")).toBe('state.fetch.body.x');
    expect(cel("={{ $('Fetch').all() }}")).toBe('state.fetch.body');
    expect(cel("={{ $('Agent').item.json.output }}")).toBe('state.agent');
    expect(cel('={{ $json.a === "x" }}')).toBe('(state.prev.a == "x")');
    expect(cel('={{ $json.name.toLowerCase() }}')).toBe('lower(state.prev.name)');
    expect(cel("={{ $json.tags.includes('vip') }}")).toBe('contains(state.prev.tags, "vip")');
    expect(cel('={{ $json.items.length > 0 }}')).toBe('(size(state.prev.items) > 0)');
    expect(cel('={{ `Hi ${$json.name}!` }}')).toBe('("Hi " + string(state.prev.name) + "!")');
    expect(cel('={{ $json["first name"] }}')).toBe('state.prev["first name"]');
    expect(cel('={{ $input.item.json.n }}')).toBe('state.prev.n');
  });

  it('keeps text with expressions as text, and plain values as they are', () => {
    const t = translateValue('=Hello {{ $json.name }}, welcome', scope(), limits, compile);
    expect(t.kind).toBe('template');
    if (t.kind === 'fail') return;
    expect(asText(t)).toBe('Hello {{ state.prev.name }}, welcome');
    expect(asCel(t)).toBe('("Hello " + string(state.prev.name) + ", welcome")');
    expect(translateValue('plain {{ text }}', scope(), limits, compile)).toEqual({ kind: 'literal', value: 'plain {{ text }}' });
    expect(asText({ kind: 'literal', value: 'plain {{ text }}' })).toBe('plain { { text }}');
    expect(asCel({ kind: 'literal', value: { a: [1, 'b'], c: { d: null } } })).toBe('{ "a": [1, "b"], "c": { "d": null } }');
  });

  it('never guesses: unknown methods, dates, the host environment, model-filled arguments and an unclear item are left for the person', () => {
    expect(fails('={{ $json.name.normalize() }}')).toContain('normalize');
    expect(fails('={{ $today.plus(1, "day") }}')).toContain('date');
    expect(fails('={{ $env.API_URL }}')).toContain('environment');
    expect(fails('={{ $vars.base }}')).toContain('variables');
    expect(fails("={{ $fromAI('to') }}")).toContain('model');
    expect(fails('={{ $json.x }}', scope({ problem: 'this step follows a merge, so which item it reads is unclear' }))).toContain('merge');
    expect(fails('={{ $json.a ?? "b" }}')).toContain('??');
    expect(fails("={{ $('Missing').item.json.x }}")).toContain('Missing');
  });

  it('every function it emits exists in the ERZA library', () => {
    const names = new Set(library.names());
    const sources = ['={{ $json.a.toUpperCase().trim() }}', "={{ $json.s.split(',').join('-') }}", '={{ parseInt($json.n, 10) + Math.round($json.f) }}', '={{ JSON.stringify($json) }}', '={{ String($json.n).startsWith("1") }}', '={{ $json.s.slice(1, 3) }}', '={{ $now }}'];
    for (const raw of sources) for (const fn of cel(raw).matchAll(/([A-Za-z_][\w.]*)\(/g)) expect(names.has(fn[1]!)).toBe(true);
  });

  it('refuses an expression over the length or depth cap, naming the cap', () => {
    const refusal = (raw: string) => { try { translateValue(raw, scope(), limits, compile); } catch (e) { if (e instanceof ImportRefusal) return e.message; throw e; } return null; };
    expect(refusal(`={{ "${'a'.repeat(2_100)}" }}`)).toContain('ACC_EXTERNAL_IMPORT_EXPR_CHARS');
    expect(refusal(`={{ ${'('.repeat(40)}1${')'.repeat(40)} }}`)).toContain('ACC_EXTERNAL_IMPORT_EXPR_DEPTH');
  });
});
