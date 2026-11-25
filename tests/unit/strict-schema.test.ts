import { describe, expect, it } from 'vitest';
import { strictSchema } from '../../server/src/features/models/adapters/chat.ts';
import { routerSchema } from '../../server/src/features/assistant/prompt.ts';

describe('strictSchema', () => {
  it('drops keywords strict providers refuse and closes open objects, at every depth', () => {
    const out = strictSchema({ type: 'object', properties: { n: { type: 'number', minimum: 0, maximum: 1 }, l: { type: 'array', items: { type: 'object', properties: {} }, maxItems: 3 } }, required: ['n'] });
    expect(out).toEqual({ type: 'object', additionalProperties: false, properties: { n: { type: 'number' }, l: { type: 'array', items: { type: 'object', properties: {}, additionalProperties: false } } }, required: ['n'] });
  });

  it('leaves the assistant router schema with no numeric bounds', () => {
    expect(JSON.stringify(strictSchema(routerSchema({ targets: new Map() } as never)))).not.toMatch(/minimum|maximum/);
  });
});
