import fs from 'node:fs';
import path from 'node:path';
import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';
import { HttpError } from '../../shared/http.ts';
import { hashOf, type ClosureEntry } from './closure.ts';
import { readZip, type ZipLimits } from './zip.ts';
import type { Created, ExportStore, ImportReceipt } from './store.ts';

export interface ImportDeps {
  store: ExportStore;
  fileBytes: number;
  zip: { files: number; unpackedBytes: number };
  adopt: (name: string, definition: WorkflowDefinition) => Promise<{ created: Created[] }>;
  drop: (created: Created[]) => Promise<void>;
}
export interface ImportResult { receipt: ImportReceipt; skipped: ClosureEntry[]; definition: WorkflowDefinition }

type Reader = (file: string) => string | null;

function readJson<T>(read: Reader, file: string, required: boolean): T | null {
  const text = read(file);
  if (text === null) { if (required) throw new HttpError(`This export has no ${file}; it is not an export.`, 422); return null; }
  try { return JSON.parse(text) as T; } catch { throw new HttpError(`${file} is not valid JSON.`, 422); }
}

export class Importer {
  private readonly d: ImportDeps;
  constructor(deps: ImportDeps) { this.d = deps; }

  import(dir: string, name: string): Promise<ImportResult> {
    const read: Reader = (file) => {
      const full = path.join(dir, file);
      let size: number;
      try { size = fs.statSync(full).size; } catch { return null; }
      if (size > this.d.fileBytes) throw new HttpError(`${file} is larger than ${this.d.fileBytes} bytes.`, 422);
      return fs.readFileSync(full, 'utf8');
    };
    return this.bring(read, name);
  }

  importZip(zip: Buffer, name: string): Promise<ImportResult> {
    const limits: ZipLimits = { files: this.d.zip.files, unpackedBytes: this.d.zip.unpackedBytes, fileBytes: this.d.fileBytes };
    const files = readZip(zip, limits);
    return this.bring((file) => files.read(file)?.toString('utf8') ?? null, name);
  }

  // Only the workflow itself is brought in, as a draft; personas and profiles stay with the sender and are listed as skipped.
  private async bring(read: Reader, name: string): Promise<ImportResult> {
    const wf = readJson<{ schemaVersion: number; contentHash: string; definition: WorkflowDefinition }>(read, 'workflow.json', true)!;
    if (wf.schemaVersion !== 1) throw new HttpError('This export is from a newer format than this ERZA reads.', 422);
    if (hashOf(wf.definition) !== wf.contentHash) throw new HttpError('workflow.json does not match its own hash; it was changed after export.', 422);
    const skipped = readJson<ClosureEntry[]>(read, 'closure/index.json', false) ?? [];
    const { created } = await this.d.adopt(name, wf.definition);
    return { receipt: await this.d.store.receipt(created), skipped, definition: wf.definition };
  }

  async remove(importId: string): Promise<void> {
    const receipt = await this.d.store.receiptOf(importId);
    if (!receipt) throw new HttpError('No such import.', 404);
    await this.d.drop(receipt.created);
    await this.d.store.forget(importId);
  }
}
