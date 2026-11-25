import os from 'node:os';
import path from 'node:path';
import { HOME_SPELLING } from './command-lexer.ts';

export interface OwnPlaces { host: string; port: number; dataDir: string }

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LOOPBACK = String.raw`127\.\d+\.\d+\.\d+|localhost|\[::1\]|0\.0\.0\.0`;
const slashes = (p: string) => p.split(/[\\/]+/).filter(Boolean).map(escaped).join(String.raw`[\\/]+`);
const APP_FOLDERS: [string, string][] = [
  [path.join('AppData', 'Roaming'), String.raw`\$env:APPDATA|\$\{env:APPDATA\}|%APPDATA%`],
  [path.join('AppData', 'Local'), String.raw`\$env:LOCALAPPDATA|\$\{env:LOCALAPPDATA\}|%LOCALAPPDATA%`],
];

const bridge = ({ host, port }: OwnPlaces) => new RegExp(String.raw`(?:${LOOPBACK}|${escaped(host)}):${port}(?!\d)`, 'i');

// The data folder, which holds the bridge token, spelled absolutely, from the home folder and from an app-data variable.
function dataFolder({ dataDir }: OwnPlaces): RegExp {
  const home = path.relative(os.homedir(), dataDir);
  const inHome = !home.startsWith('..') && !path.isAbsolute(home);
  const spellings = [`(?<![\\w.])${slashes(dataDir)}`];
  if (inHome) {
    spellings.push(`(?:${HOME_SPELLING})[\\\\/]+${slashes(home)}`);
    for (const [prefix, variable] of APP_FOLDERS) if (home.toLowerCase().startsWith(prefix.toLowerCase() + path.sep)) spellings.push(`(?:${variable})[\\\\/]+${slashes(home.slice(prefix.length + 1))}`);
  }
  return new RegExp(`(?:${spellings.join('|')})(?![\\w-])`, 'i');
}

const TOKEN_HEADER = /\bx-acc-token\b/i;
const KEY_FILE = /\bapi-provider-keys\.json\b/i;
const SESSION_TOKEN = /\bACC_SESSION_TOKEN\b/i;
// ACC_* settings read through an environment variable, and a dump of the whole environment.
const ENV_READ = /(?:\$env:|\$\{env:|%|\$\{?)ACC_\w+|\bprintenv\s+ACC_|\b(?:get-childitem|get-item|gci|ls|dir)\s+(?:-path\s+)?env:|(?:^|[;&|\n(]\s*)(?:printenv|env)\s*(?:$|[;&|\n)])/i;

// Where more of ERZA's own surface is added (a pairing endpoint, another secret file): a function from the places to a
// pattern a command must not contain. A match is refused: ERZA never runs it.
export const SURFACE_PATTERNS: ((places: OwnPlaces) => RegExp | null)[] = [bridge, dataFolder, () => TOKEN_HEADER, () => KEY_FILE, () => SESSION_TOKEN, () => ENV_READ];

export const ownSurface = (places: OwnPlaces): RegExp[] => SURFACE_PATTERNS.map((build) => build(places)).filter((r): r is RegExp => r !== null);

export interface SurfaceMatcher { test(text: string): boolean }

// A worktree ERZA made before ACC_ISOLATION_DIR moved out may live in its data folder, so the session's own folder, written absolutely, is not the data folder;
// a path that climbs out of it with .. still is, the same exemption isProtected gives a read.
export function ownSurfaceFor(places: OwnPlaces, root: string): SurfaceMatcher[] {
  const patterns = ownSurface(places);
  const rel = path.relative(places.dataDir, root);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return patterns;
  const end = String.raw`(?=$|[\s;|&<>()]|['"](?:$|[\s;|&<>()'"]))`;
  const own = new RegExp(String.raw`(?<![\w.])${slashes(root)}((?:[\\/]+[^\s'"\x60;|&<>()$*?%~!{}\[\]]*)?)${end}`, 'gi');
  const strip = (text: string) => text.replace(own, (whole, tail: string) => (tail.split(/[\\/]+/).includes('..') ? whole : '.'));
  return patterns.map((p) => ({ test: (text: string) => p.test(strip(text)) }));
}
