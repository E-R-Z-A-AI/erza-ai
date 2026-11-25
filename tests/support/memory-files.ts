import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FileRef } from '../../contracts/files.ts';
import type { Scope } from '../../server/src/features/access/index.ts';
import { FileRefused, type FileOrigin, type FileStat, type FileStore } from '../../server/src/features/files/index.ts';
import { sniff } from '../../server/src/features/files/sniff.ts';
import { ZipReader } from '../../server/src/shared/zip.ts';
import { tempDir } from './fixture.ts';

interface Held { scope: Scope; ref: FileRef; bytes: Buffer; origin: FileOrigin; declared: string }

// The FileStore port in memory, with the same scope rule and content typing as the disk store, for step and conformance tests.
export function memoryFileStore(): FileStore & { files: Map<string, Held>; add(scope: Scope, name: string, bytes: Buffer | string): FileRef } {
  const files = new Map<string, Held>();
  const dir = tempDir('memory-files');
  const held = (scope: Scope, id: string) => {
    const h = files.get(id);
    if (!h || h.scope.kind !== scope.kind || h.scope.id !== scope.id) throw new FileRefused('not-found', 'There is no such file.');
    return h;
  };
  const add = (scope: Scope, name: string, data: Buffer | string, declared = '', origin: FileOrigin = { source: 'upload' }): FileRef => {
    const bytes = Buffer.from(data);
    const found = sniff(bytes, name, () => new ZipReader(bytes, 0).names());
    if (!found) throw new FileRefused('type-not-allowed', 'This kind of file is not accepted.');
    const ref = { fileId: randomUUID(), name, mime: found.mime, size: bytes.length };
    files.set(ref.fileId, { scope, ref, bytes, origin, declared });
    return ref;
  };
  return {
    files,
    add: (scope, name, bytes) => add(scope, name, bytes),
    put: async (scope, name, mime, body, meta) => add(scope, name, Buffer.from(await new Response(body).arrayBuffer()), mime, meta),
    open: async (scope, id) => new Response(new Uint8Array(held(scope, id).bytes)).body!,
    stat: async (scope, id): Promise<FileStat> => { const h = held(scope, id); return { ...h.ref, scope, createdAt: '', expiresAt: '', origin: h.origin, declaredMime: h.declared || null }; },
    remove: async (scope, id) => { held(scope, id); files.delete(id); },
    tempPath: async (scope, id) => { const p = path.join(dir, randomUUID()); fs.writeFileSync(p, held(scope, id).bytes); return { path: p, release: async () => fs.rmSync(p, { force: true }) }; },
    sweep: async () => 0,
  };
}
