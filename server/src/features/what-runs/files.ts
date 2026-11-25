import fs from 'node:fs';
import path from 'node:path';
import { isWithin } from '../../shared/paths.ts';

export type ConfigRead = { found: false } | { found: true; text: string } | { found: true; unreadable: string };

// A file in the folder is read as data only when it is a regular file whose real location is inside the folder.
export function readConfig(root: string, rel: string, limitChars: number): ConfigRead {
  const full = path.join(root, rel);
  try {
    if (!fs.lstatSync(full, { throwIfNoEntry: false })) return { found: false };
    const real = fs.realpathSync.native(full);
    if (!isWithin(fs.realpathSync.native(root), real)) return { found: true, unreadable: 'links outside the folder' };
    const stat = fs.statSync(real);
    if (!stat.isFile()) return { found: true, unreadable: 'not a file' };
    if (stat.size > limitChars) return { found: true, unreadable: `larger than ${limitChars} characters` };
    return { found: true, text: fs.readFileSync(real, 'utf8').replace(/^﻿/, '') };
  } catch {
    return { found: true, unreadable: 'could not be opened' };
  }
}

export type JsonRead = { found: false } | { found: true; json: Record<string, unknown> } | { found: true; unreadable: string };

export function readJsonConfig(root: string, rel: string, limitChars: number): JsonRead {
  const read = readConfig(root, rel, limitChars);
  if (!read.found || 'unreadable' in read) return read;
  try {
    const json: unknown = JSON.parse(read.text);
    return json && typeof json === 'object' && !Array.isArray(json) ? { found: true, json: json as Record<string, unknown> } : { found: true, unreadable: 'not a JSON object' };
  } catch {
    return { found: true, unreadable: 'not valid JSON' };
  }
}
