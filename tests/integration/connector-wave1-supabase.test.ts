import { describe, expect, it } from 'vitest';
import { harness } from '../support/connectors.ts';

const KEY = 'sb-anon-key-0123456789';
const make = (fetchFn?: typeof fetch) => harness('supabase', { settings: { project: 'abcdefghij', table: 'notes', watch_column: 'created_at' }, creds: { key: KEY }, ...(fetchFn ? { fetchFn } : {}) });

describe('supabase', () => {
  it('runs every action and the trigger against its recorded answer', async () => {
    const h = make();
    expect((await h.calls.execute('c1', 'supabase', 'select-rows', { select: '*', column: 'id', op: 'eq', value: '5' })).output).toEqual([{ id: 5, title: 'Note 5', created_at: '2026-11-25T10:00:00+00:00' }]);
    expect((await h.calls.execute('c1', 'supabase', 'select-rows', {})).output).toHaveLength(2);
    expect((await h.calls.execute('c1', 'supabase', 'insert-rows', { rows: [{ title: 'Note 6' }] })).ok).toBe(true);
    expect((await h.calls.execute('c1', 'supabase', 'update-rows', { values: { title: 'Changed' }, column: 'id', op: 'eq', value: '5' })).ok).toBe(true);
    expect((await h.calls.execute('c1', 'supabase', 'delete-rows', { column: 'id', op: 'eq', value: '5' })).ok).toBe(true);
    expect(((await h.calls.poll(h.rec, h.def, h.def.triggers[0] as never, undefined)).body as unknown[])).toHaveLength(2);
  });

  it('update and delete without a filter are refused before any request', async () => {
    const h = make();
    await expect(h.calls.execute('c1', 'supabase', 'update-rows', { values: { title: 'x' } })).rejects.toThrow(/"column" is required/);
    await expect(h.calls.execute('c1', 'supabase', 'delete-rows', {})).rejects.toThrow(/"column" is required/);
    expect(h.seen).toHaveLength(0);
  });

  it('a column or operator outside the pattern is refused', async () => {
    const h = make();
    await expect(h.calls.execute('c1', 'supabase', 'delete-rows', { column: 'id;drop', op: 'eq', value: '1' })).rejects.toThrow(/"column" does not look right/);
    await expect(h.calls.execute('c1', 'supabase', 'delete-rows', { column: 'id', op: 'or', value: '1' })).rejects.toThrow(/"op" must be one of/);
    await expect(h.calls.execute('c1', 'supabase', 'select-rows', { table: 'notes?select=secret' })).rejects.toThrow(/"table" does not look right/);
    for (const word of ['select', 'order', 'limit', 'offset', 'or', 'and', 'not', 'on_conflict', 'columns']) {
      await expect(h.calls.execute('c1', 'supabase', 'delete-rows', { column: word, op: 'eq', value: '1' })).rejects.toThrow(/"column" does not look right/);
    }
    expect(h.seen).toHaveLength(0);
  });

  it('the key goes in apikey and in the bearer header and in no URL', async () => {
    const h = make();
    await h.calls.execute('c1', 'supabase', 'delete-rows', { column: 'id', op: 'eq', value: '5' });
    const s = h.seen[0]!;
    expect(s.url).not.toContain(KEY);
    expect(s.init!.headers).toMatchObject({ apikey: KEY, authorization: `Bearer ${KEY}` });
  });

  it('a short page ends the paginator', async () => {
    const offsets: string[] = [];
    const h = make(async (u) => { const url = new URL(String(u)); offsets.push(url.searchParams.get('offset')!); return Response.json(Array.from({ length: offsets.length === 1 ? 100 : 37 }, (_, i) => ({ id: i }))); });
    const out = await h.calls.execute('c1', 'supabase', 'select-rows', {});
    expect(offsets).toEqual(['0', '100']);
    expect(out.output).toHaveLength(137);
  });
});
