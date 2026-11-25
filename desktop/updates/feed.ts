import type { FeedEntry } from '../../contracts/desktop.ts';

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
// A file name beside the feed entry, never a path or another address.
const FILE = /^[\w.-]+\.exe$/i;
const SHA512_BASE64 = /^[A-Za-z0-9+/]{86}==$/;

// Semantic version order; a pre-release sorts before its release.
export function compareVersions(a: string, b: string): number {
  const x = VERSION.exec(a);
  const y = VERSION.exec(b);
  if (!x || !y) throw new Error(`Not a version: ${x ? b : a}`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i]);
    if (d) return Math.sign(d);
  }
  if (x[4] === y[4]) return 0;
  if (!x[4]) return 1;
  if (!y[4]) return -1;
  return x[4] < y[4] ? -1 : 1;
}

export function parseEntry(raw: unknown): FeedEntry {
  const e = raw as Partial<FeedEntry> | null;
  if (!e || typeof e !== 'object') throw new Error('The update feed did not send an entry.');
  if (typeof e.version !== 'string' || !VERSION.test(e.version)) throw new Error('The update feed names no valid version.');
  if (typeof e.file !== 'string' || !FILE.test(e.file)) throw new Error('The update feed names no installer file.');
  if (typeof e.sha512 !== 'string' || !SHA512_BASE64.test(e.sha512)) throw new Error('The update feed gives no SHA-512 for the installer.');
  if (!Number.isSafeInteger(e.size) || (e.size as number) <= 0) throw new Error('The update feed gives no size for the installer.');
  return { version: e.version, file: e.file, sha512: e.sha512, size: e.size as number, releaseDate: typeof e.releaseDate === 'string' ? e.releaseDate : '' };
}

// Only https, or a folder on this computer: nothing that runs is fetched over plain http.
export function feedFolder(address: string): URL {
  let url: URL;
  try { url = new URL(address.endsWith('/') ? address : `${address}/`); } catch { throw new Error(`The update address ${address} is not an address.`); }
  if (url.protocol !== 'https:' && url.protocol !== 'file:') throw new Error(`The update address must start with https:// (or file:// for a folder on this computer), not ${url.protocol}`);
  if (url.username || url.password) throw new Error('The update address may not carry a user name or password.');
  return url;
}

export const entryAddress = (folder: URL, channel: string): URL => new URL(`${channel}.json`, folder);
export const installerAddress = (folder: URL, entry: FeedEntry): URL => new URL(entry.file, folder);
