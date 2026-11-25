import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { PersonaDirectory, PersonaPlacements, PersonaStore } from '../../server/src/features/personas/index.ts';
import { fieldsFromV1 } from '../../server/src/features/personas/legacy.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { tempDir } from '../support/fixture.ts';

describe('one compile path for chat and workflow steps (AC-6)', () => {
  it('a workflow step sends the same text as the directory gives a chat, file text included', async () => {
    const dir = tempDir('persona-paths');
    const file = path.join(dir, 'extra.md');
    fs.writeFileSync(file, 'FROM-THE-FILE');
    const config = loadConfig({ ACC_DATA_DIR: path.join(dir, 'data') });
    const store = new PersonaStore(new Store(config.dataDir), config);
    const made = store.create(fieldsFromV1({ name: 'Writer', instructions: 'OLD-INSTRUCTIONS', instructionsFile: file, profileId: 'claude', denies: ['write'], budgetUsdPerMonth: null, next: null }));
    const directory = new PersonaDirectory(store, config, new PersonaPlacements(new Store(config.dataDir)));

    const extras: Record<string, unknown>[] = [];
    const record = { id: 's1', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] };
    const run = sessionStep({
      labelChars: 120,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: ((_p: unknown, _r: unknown, _t: unknown, _m: unknown, more: Record<string, unknown>) => { extras.push(more); return record; }) as never, get: () => record as never, cancel: () => true as never },
      projects: { get: () => ({ id: 'proj' }) as never }, personas: directory, pollMs: 1,
    });
    const out = await run({ projectId: 'proj', personaId: made.id, prompt: 'go', nodeId: 'n', onHandle: () => {}, signal: new AbortController().signal } as never);
    expect(out.text).toBe('done');
    const chat = await directory.open(made.id);
    expect(extras[0].personaInstructions).toBe(chat.text);
    expect(chat.text).toContain('OLD-INSTRUCTIONS\n\nFROM-THE-FILE');
    expect(extras[0].persona).toEqual(chat.session);
  });
});
