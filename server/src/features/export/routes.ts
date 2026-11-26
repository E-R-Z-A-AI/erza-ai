import fs from 'node:fs';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import type { WorkflowExportResponse, WorkflowImportResponse } from '../../../../contracts/workflows.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { LocalIdentity } from '../access/index.ts';
import { needsOf, personaNeedsOf } from '../workflows/index.ts';
import type { Importer } from './importer.ts';
import { parseEvals, parseOptions } from './options.ts';
import type { ExportService } from './service.ts';
import { writeZip } from './zip.ts';

const ZIP_TYPE = /^application\/(zip|x-zip-compressed|octet-stream)\b/i;

export interface ExportRouteDeps { service: ExportService; importer: Importer; nameChars: number; zipBytes: number; maxDocuments: number; maxEvals: number; hasPersona: (id: string) => boolean }

export function exportRoutes({ service, importer, nameChars, zipBytes, maxDocuments, maxEvals, hasPersona }: ExportRouteDeps): Hono {
  const app = new Hono();
  const who = (c: Context) => { const a = new LocalIdentity().resolve(c); return a ? `${a.kind}:${a.id}` : 'unknown'; };
  const versionOf = (raw: unknown): string | null => {
    if (raw !== undefined && typeof raw !== 'string') throw new HttpError('versionId: a version id, or leave it out for the published one.');
    return raw || null;
  };

  const optionsOf = (raw: Record<string, unknown>) => parseOptions(raw, { documents: maxDocuments });
  const audienceOf = (raw: unknown) => optionsOf({ audience: raw === '' ? undefined : raw });
  const respond = async (c: Context, body: Record<string, unknown>) => {
    const result = await service.export(c.req.param('wid')!, versionOf(body.versionId), who(c), parseEvals(body.evals, maxEvals), optionsOf(body));
    return { result, response: { exportId: result.record.exportId, path: result.path, files: result.files, summary: result.summary, publicKey: result.publicKey } satisfies WorkflowExportResponse };
  };
  const zipOf = (result: Awaited<ReturnType<ExportService['export']>>) => {
    const files = new Map(result.files.map((f) => [f, fs.readFileSync(path.join(result.path, f))] as const));
    return new Response(new Uint8Array(writeZip(files)), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="workflow-v${result.summary.version.number}.zip"` } });
  };

  app.post('/api/workflows/:wid/export', async (c) => c.json((await respond(c, await readBody(c))).response, 201));
  app.post('/api/workflows/:wid/export.zip', async (c) => zipOf((await respond(c, await readBody(c))).result));
  app.post('/api/workflows/:wid/export-preview', async (c) => {
    const body = await readBody(c);
    // A preview answers whether the export can be made, so a refusal is its answer, not a failed request.
    try { return c.json({ summary: (await service.bundle(c.req.param('wid'), versionOf(body.versionId), parseEvals(body.evals, maxEvals), optionsOf(body))).summary, refused: null }); } catch (e) {
      if (e instanceof HttpError && e.code === 'export-refused') return c.json({ summary: null, refused: e.message });
      throw e;
    }
  });
  app.get('/api/workflows/:wid/export-summary', async (c) => c.json({ summary: (await service.bundle(c.req.param('wid'), versionOf(c.req.query('versionId')), [], audienceOf(c.req.query('audience')))).summary }));
  app.get('/api/workflows/:wid/export.zip', async (c) => zipOf(await service.export(c.req.param('wid'), versionOf(c.req.query('versionId')), who(c), [], audienceOf(c.req.query('audience')))));

  app.post('/api/workflow-imports', async (c) => {
    const type = c.req.header('content-type') ?? '';
    const asZip = ZIP_TYPE.test(type);
    let name = 'Imported workflow';
    const named = (raw: unknown) => { if (typeof raw === 'string' && raw.trim()) name = raw.trim(); if (name.length > nameChars) throw new HttpError(`name: at most ${nameChars} characters.`); };
    let imported;
    if (asZip) {
      named(c.req.query('name'));
      if (Number(c.req.header('content-length') ?? 0) > zipBytes) throw new HttpError(`The zip is larger than ${zipBytes} bytes.`, 413);
      const zip = Buffer.from(await c.req.arrayBuffer());
      if (zip.length > zipBytes) throw new HttpError(`The zip is larger than ${zipBytes} bytes.`, 413);
      imported = await importer.importZip(zip, name);
    } else {
      const body = await readBody(c);
      if (typeof body.path !== 'string' || !body.path) throw new HttpError('path: the folder of the export, or send the zip itself with the content type application/zip.');
      named(body.name);
      imported = await importer.import(body.path, name);
    }
    const { receipt, skipped, definition } = imported;
    return c.json({ importId: receipt.importId, workflowId: receipt.created.find((x) => x.kind === 'workflow')!.id, created: receipt.created, skipped: skipped.map((s) => ({ kind: s.kind, id: s.id })), draft: true, needs: [...needsOf(definition), ...personaNeedsOf(definition, hasPersona)] } satisfies WorkflowImportResponse, 201);
  });
  app.delete('/api/workflow-imports/:iid', async (c) => { await importer.remove(c.req.param('iid')); return c.json({ ok: true }); });
  return app;
}
