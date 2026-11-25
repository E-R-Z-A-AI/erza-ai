import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Download } from 'playwright-core';
import type { FileRef } from '../../../../contracts/files.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Scope } from '../access/index.ts';
import type { FileStore } from '../files/index.ts';
import type { BrowserLog } from './action-log.ts';
import { hostOf } from './inspect.ts';
import type { LiveBrowser } from './sessions.ts';

export interface BrowserFiles { store: FileStore; scope: Scope }
export interface DownloadDeps { config: Config; log: BrowserLog; audit: Audit; files: BrowserFiles }

// A download lands in the session's own folder first, then in the file store under the store's own limits and type checks.
// It is never opened or run; the agent gets a FileRef.
export function keepDownload(d: DownloadDeps, b: LiveBrowser): (download: Download) => void {
  return (download) => { void keep(d, b, download); };
}

async function keep(d: DownloadDeps, b: LiveBrowser, download: Download): Promise<void> {
  const c = d.config;
  const host = hostOf(download.url()) || null;
  const refuse = async (why: string) => {
    b.notes.push(`A download from ${host ?? 'the page'} was not kept: ${why}`);
    await download.delete().catch(() => {});
    await d.log.append(b.id, { actor: 'app', kind: 'download', class: 'refused', host, outcome: `refused: ${why}` }).catch(() => {});
    d.audit({ actor: 'app', area: 'browser', action: 'browser download refused', projectId: b.projectId, detail: `${b.id} · ${host ?? ''} · ${why}`, outcome: 'refused' });
  };
  if (b.files.size + b.pendingDownloads >= c.browserDownloadsPerSession) { await download.cancel().catch(() => {}); return refuse(`this browser kept ${c.browserDownloadsPerSession} files already (ACC_BROWSER_DOWNLOADS_PER_SESSION)`); }
  b.pendingDownloads++;
  try { await store(d, b, download, refuse, host); } finally { b.pendingDownloads--; }
}

// The download folder holds the unfinished file under its own name, so its size is watched while the bytes arrive.
async function store(d: DownloadDeps, b: LiveBrowser, download: Download, refuse: (why: string) => Promise<void>, host: string | null): Promise<void> {
  const c = d.config;
  const dir = path.join(b.dir, 'downloads');
  let over = 0;
  const watch = setInterval(() => {
    try { for (const f of fs.readdirSync(dir)) { const n = fs.statSync(path.join(dir, f)).size; if (n > c.browserDownloadMaxBytes && !over) { over = n; void download.cancel().catch(() => {}); } } } catch { /* the folder is not there yet */ }
  }, c.browserDownloadPollMs);
  const file = await download.path().catch(() => null).finally(() => clearInterval(watch));
  if (over) return refuse(`it grew past ${c.browserDownloadMaxBytes} bytes while downloading (ACC_BROWSER_DOWNLOAD_MAX_BYTES)`);
  if (!file || b.status === 'closed') return refuse('the download did not finish');
  const size = fs.statSync(file).size;
  if (size > c.browserDownloadMaxBytes) return refuse(`it is ${size} bytes, more than ${c.browserDownloadMaxBytes} (ACC_BROWSER_DOWNLOAD_MAX_BYTES)`);
  try {
    const body = Readable.toWeb(fs.createReadStream(file)) as ReadableStream<Uint8Array>;
    const ref = await d.files.store.put(d.files.scope, download.suggestedFilename() || 'download', 'application/octet-stream', body, { source: 'download', ...(b.owner.kind === 'run' ? { runId: b.owner.id } : {}) });
    b.files.set(ref.fileId, ref);
    await download.delete().catch(() => {});
    b.notes.push(`Downloaded ${JSON.stringify(ref.name)} (${ref.mime}, ${ref.size} bytes) into ERZA's file store as file ${ref.fileId}. It is not opened or run.`);
    await d.log.append(b.id, { actor: 'app', kind: 'download', class: 'read', host, outcome: `kept as file ${ref.fileId}`, detail: `${ref.mime} · ${ref.size} bytes` }).catch(() => {});
    d.audit({ actor: 'app', area: 'browser', action: 'browser download kept', projectId: b.projectId, detail: `${b.id} · ${host ?? ''} · ${ref.fileId} · ${ref.mime} · ${ref.size} bytes`, outcome: 'kept' });
  } catch (e) {
    await refuse((e as Error).message);
  }
}

// Only a file this browser holds: one it downloaded. A path, or anyone else's file, is never uploaded.
export function heldFile(b: LiveBrowser, raw: unknown): FileRef {
  if (typeof raw !== 'string' || !/^[0-9a-f-]{36}$/i.test(raw)) throw new HttpError('fileId must be the id of a file this browser downloaded; a path is never uploaded.', 422);
  const ref = b.files.get(raw);
  if (!ref) throw new HttpError('This browser holds no file with that id; only files it downloaded can be uploaded.', 403);
  return ref;
}

export async function bytesOf(files: BrowserFiles, ref: FileRef, max: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = (await files.store.open(files.scope, ref.fileId)).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); throw new HttpError(`The file is larger than ${max} bytes (ACC_BROWSER_DOWNLOAD_MAX_BYTES).`, 413); }
    parts.push(value);
  }
  return Buffer.concat(parts);
}
