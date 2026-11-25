import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from '../../shared/http.ts';
import { isWithin } from '../../shared/paths.ts';
import { isSensitive } from '../artifacts/index.ts';

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', weba: 'audio/webm',
  webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska',
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp', heic: 'image/heic',
};

const outside = (resolved: string, root: string) => `Only paths inside the project are allowed: ${resolved} is outside ${root}. Copy the file into the project first.`;

// Why a path given to one of ERZA's file tools leaves the session's folder, through its spelling or a link, or null when it stays inside.
export function outsideFolder(root: string, relative: string): string | null {
  const joined = path.resolve(root, relative.trim().replace(/\\/g, '/'));
  if (!isWithin(root, joined)) return outside(joined, root);
  if (!fs.existsSync(joined)) return null;
  const real = fs.realpathSync.native(joined);
  return isWithin(fs.realpathSync.native(root), real) ? null : outside(real, root);
}

// A file a model service may read: resolved against the session's folder, inside it once links are resolved, never a credential file.
export function modelInput(root: string, relative: unknown, accepts: readonly string[], maxBytes: number): { real: string; mime: string } {
  if (typeof relative !== 'string' || !relative.trim() || relative.includes('\0')) throw new HttpError('path must be the file\'s path relative to the project folder.');
  const shown = relative.trim().replace(/\\/g, '/');
  const left = outsideFolder(root, shown);
  if (left) throw new HttpError(left, 400);
  const joined = path.resolve(root, shown);
  if (!fs.existsSync(joined)) throw new HttpError(`There is no file at ${joined}.`, 404);
  const real = fs.realpathSync.native(joined);
  const realRoot = fs.realpathSync.native(root);
  const inside = path.relative(realRoot, real).split(path.sep).join('/');
  if (isSensitive(shown) || isSensitive(inside)) throw new HttpError(`${shown} holds credentials; ERZA never hands it to a service.`, 403);
  const stat = fs.statSync(real);
  if (!stat.isFile()) throw new HttpError(`${shown} is not a file.`);
  if (stat.size > maxBytes) throw new HttpError(`${shown} is ${Math.ceil(stat.size / 1e6)} MB; ERZA sends files up to ${Math.floor(maxBytes / 1e6)} MB.`, 413);
  const ext = path.extname(real).slice(1).toLowerCase();
  const mime = MIME[ext];
  if (!mime || !(accepts.includes(mime) || accepts.includes(`${mime.split('/')[0]}/*`))) throw new HttpError(`The service set up in ERZA does not read .${ext || '(no extension)'} files. It reads: ${accepts.join(', ') || 'nothing listed'}.`, 415);
  return { real, mime };
}
