import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCatalog, mapEffort } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

function setup(user?: string) {
  const dir = tempDir('catalog');
  if (user !== undefined) fs.writeFileSync(path.join(dir, 'model-catalog.json'), user);
  return loadConfig({ ...isolatedEnv(dir), ACC_MODEL_CATALOG_USER_FILE: path.join(dir, 'model-catalog.json') });
}

describe('model catalog', () => {
  it('ships entries whose unknown fields are null, never zero', () => {
    const { entries } = loadCatalog(setup());
    expect(entries.length).toBeGreaterThan(5);
    expect(entries.find((e) => e.id === 'gemini-3.8-flash')?.contextTokens).toBeNull();
  });

  it('lets a user entry replace a shipped one and add a new one', () => {
    const { entries, problem } = loadCatalog(setup(JSON.stringify([{ id: 'gpt-5', provider: 'openai', contextTokens: 1, source: 'mine' }, { id: 'x', provider: 'own' }])));
    expect(problem).toBeNull();
    expect(entries.find((e) => e.id === 'gpt-5')).toMatchObject({ contextTokens: 1, source: 'mine', price: null, effort: null });
    expect(entries.some((e) => e.id === 'x')).toBe(true);
  });

  it('ignores a broken user file and says so', () => {
    const { entries, problem } = loadCatalog(setup('{ nope'));
    expect(entries.length).toBeGreaterThan(5);
    expect(problem).toContain('not used');
  });

  it('merges discovered models with nulls and does not override known ones', () => {
    const { entries } = loadCatalog(setup(), [{ provider: 'ollama-local', id: 'llama3', local: true }, { provider: 'openai', id: 'gpt-5', local: false }]);
    expect(entries.find((e) => e.id === 'llama3')).toMatchObject({ source: 'discovered', price: null, contextTokens: null, local: true });
    expect(entries.find((e) => e.id === 'gpt-5')?.source).not.toBe('discovered');
  });
});

describe('mapEffort', () => {
  it('maps the three levels onto a three-level model exactly', () => {
    expect(mapEffort('standard', ['low', 'medium', 'high'])).toMatchObject({ level: 'medium', mapped: false });
    expect(mapEffort('deep', ['low', 'medium', 'high']).level).toBe('high');
  });

  it('maps to the nearest level and says so', () => {
    expect(mapEffort('standard', ['low', 'high'])).toMatchObject({ level: 'high', mapped: true });
    expect(mapEffort('light', ['minimal', 'low', 'medium', 'high']).level).toBe('minimal');
    expect(mapEffort('standard', ['only']).mapped).toBe(true);
  });

  it('sends nothing for a model with no listed levels', () => {
    expect(mapEffort('deep', null)).toMatchObject({ level: null, mapped: false });
  });
});
