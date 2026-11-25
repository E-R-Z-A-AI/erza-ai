import { Hono, type Context } from 'hono';
import type { ExternalPreviewResponse, ExternalSaveResponse } from '../../../../contracts/external-import.ts';
import { HttpError } from '../../shared/http.ts';
import { readCapped } from '../../shared/read-capped.ts';
import type { ExternalImports } from './service.ts';
import { ImportRefusal } from './source/schema.ts';

export interface ExternalImportRouteDeps { imports: ExternalImports; enabled: boolean; bytes: number; ms: number }

export function externalImportRoutes({ imports, enabled, bytes, ms }: ExternalImportRouteDeps): Hono {
  const app = new Hono();
  // The body is the file itself, read up to the cap and never further, so an oversized file is refused before it is parsed.
  const read = async (c: Context): Promise<{ body: Record<string, unknown>; size: number }> => {
    if (!enabled) throw new HttpError('Importing a workflow from another automation tool is switched off (ACC_WORKFLOW_EXTERNAL_IMPORT).', 403, 'external-import-off');
    const tooLarge = () => { imports.refused('too-large'); return new ImportRefusal('too-large', `The file is larger than ${bytes} bytes; nothing was imported (ACC_EXTERNAL_IMPORT_BYTES).`, 413); };
    if (Number(c.req.header('content-length') ?? 0) > bytes) throw tooLarge();
    let text: string;
    try { text = await readCapped(c.req.raw.body, bytes, ms); } catch (e) { throw e instanceof HttpError && e.status === 413 ? tooLarge() : e; }
    let body: unknown;
    try { body = JSON.parse(text || '{}'); } catch { imports.refused('invalid'); throw new ImportRefusal('invalid', 'The request is not valid JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) { imports.refused('invalid'); throw new ImportRefusal('invalid', 'The request must be a JSON object with the workflow in it.'); }
    return { body: body as Record<string, unknown>, size: Buffer.byteLength(text) };
  };
  const nameOf = (raw: unknown) => (typeof raw === 'string' && raw.trim() ? raw.trim() : undefined);

  app.post('/api/external-imports/preview', async (c) => {
    const { body, size } = await read(c);
    return c.json((await imports.preview(body.workflow, nameOf(body.name), size)) satisfies ExternalPreviewResponse);
  });
  app.post('/api/external-imports', async (c) => {
    const { body } = await read(c);
    return c.json((await imports.save(body.workflow, nameOf(body.name), body.manifestHash)) satisfies ExternalSaveResponse, 201);
  });
  app.delete('/api/external-imports/:iid', async (c) => {
    if (!enabled) throw new HttpError('Importing a workflow from another automation tool is switched off (ACC_WORKFLOW_EXTERNAL_IMPORT).', 403, 'external-import-off');
    await imports.remove(c.req.param('iid'));
    return c.json({ ok: true });
  });
  return app;
}
