import { describe, expect, it } from 'vitest';
import { DocumentEmbedder, type Metered } from '../../server/src/features/documents/models.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

describe('document embeddings through the model meter', () => {
  it('sends every batch through the meter as an embeddings call, so the daily cap and call log cover it', async () => {
    const config = loadConfig({ ...isolatedEnv(tempDir('doc-meter')), ACC_DOCUMENTS_EMBED_BATCH: '2' });
    const calls: Parameters<Metered>[0][] = [];
    // The stand-in meter answers without running the call, so no request leaves the test.
    const metered = (async (call: Parameters<Metered>[0]) => { calls.push(call); return [[1], [2]]; }) as Metered;
    const vectors = await new DocumentEmbedder(config, metered).embed(['a', 'b', 'c']);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ category: 'embeddings', adapter: 'ollama', provider: 'documents' });
    expect(vectors).toHaveLength(4);
  });
});
