import { describe, expect, it } from 'vitest';
import { buildRequest, inputProblems } from '../../server/src/features/connections/mapping.ts';

describe('templated query keys and checked inputs', () => {
  it('a {column} key takes the input value, and a missing one drops the pair', () => {
    const action = { method: 'GET' as const, path: '/rest/v1/{table}', query: { select: '*', '{column}': '{op}.{value}' } };
    expect(buildRequest('https://p.supabase.co', action, { column: 'id', op: 'eq', value: 5 }, { table: 'notes' }).url).toBe('https://p.supabase.co/rest/v1/notes?select=*&id=eq.5');
    expect(buildRequest('https://p.supabase.co', action, {}, { table: 'notes' }).url).toBe('https://p.supabase.co/rest/v1/notes?select=*');
  });

  it('an input outside its enum or pattern is refused', () => {
    const schema = { type: 'object' as const, properties: { column: { type: 'string' as const, pattern: '^[a-z][a-z0-9_]{0,62}$' }, op: { type: 'string' as const, enum: ['eq', 'neq'] } } };
    expect(inputProblems(schema, { column: 'name', op: 'eq' })).toEqual([]);
    expect(inputProblems(schema, { column: 'a;drop', op: 'eq' })).toEqual(['"column" does not look right.']);
    expect(inputProblems(schema, { column: 'id', op: 'or' })).toEqual(['"op" must be one of eq, neq.']);
  });
});
