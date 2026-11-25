import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { parseExport } from './import.ts';
import type { MemoryImporter } from './importer.ts';

// The file lives only in memory for the length of the request; the job keeps just the person's own words.
export function importRoutes({ config, importer }: { config: Config; importer: MemoryImporter }): Hono {
  const app = new Hono();
  const limit = bodyLimit({ maxSize: config.memoryImportMaxBytes, onError: (c) => c.json({ error: `An export may be at most ${config.memoryImportMaxBytes} bytes.` }, 413) });
  const parsed = async (req: Request) => {
    const file = Buffer.from(await req.arrayBuffer());
    if (!file.length) throw new HttpError('The file is empty.');
    return parseExport(file, config.memoryImportInflatedBytes);
  };

  app.post('/api/memory/import/preview', limit, async (c) => c.json(importer.preview(await parsed(c.req.raw))));
  app.post('/api/memory/import', limit, async (c) => c.json(importer.start(await parsed(c.req.raw)), 202));
  app.get('/api/memory/import', (c) => c.json(importer.status()));
  app.delete('/api/memory/import', (c) => c.json(importer.cancel()));
  return app;
}
