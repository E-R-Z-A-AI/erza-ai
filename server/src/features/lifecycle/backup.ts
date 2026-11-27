import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { STRUCTURED_DIR, STRUCTURED_DUMP } from '../../shared/infrastructure/database/index.ts';
import { DATA_FORMAT, readDataFormat } from './data-folder.ts';

export interface BackupManifest { kind: 'erza-backup'; version: 1; createdAt: string; source: string; dataFormat: number | null; full: boolean; files: number; bytes: number; left: string[] }

const MANIFEST = 'manifest.json';
const BACKUP = 'erza-backup-';
const SAFETY = 'erza-before-restore-';
const RESTORING = 'erza-restoring-';
const stamp = (d = new Date()) => d.toISOString().slice(0, 19).replace(/:/g, '-');

export class BackupError extends Error {}

const inside = (root: string, p: string) => { const r = path.relative(root, p); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : null; };

// Never copied: the per-start token, temp files, the separate copies, which are git worktrees tied to their repository,
// and the embedded database's live files, which a copy could catch mid-write; its dump is kept instead.
// Rebuildable indexes and the restore points, which can be large, only with full.
function leftOut(config: Config, full: boolean): string[] {
  const always = ['token', 'browser-sessions.json', 'desktop/profile', STRUCTURED_DIR, `${STRUCTURED_DIR}.lock`, STRUCTURED_DUMP, inside(config.dataDir, config.isolationDir), inside(config.dataDir, config.isolationLegacyDir), inside(config.dataDir, config.voiceTempDir), inside(config.dataDir, config.browserLiveDir), inside(config.dataDir, config.browserProfilesDir)];
  const rebuildable = full ? [] : ['knowledge', inside(config.dataDir, config.skillVectorsFile), inside(config.dataDir, config.restoreDir)];
  return [...always, ...rebuildable].filter((p): p is string => !!p);
}

export function tally(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    files++;
    bytes += fs.statSync(path.join(e.parentPath, e.name)).size;
  }
  return { files, bytes };
}

function freeName(parent: string, prefix: string): string {
  const base = path.join(parent, `${prefix}${stamp()}`);
  let dir = base;
  for (let n = 2; fs.existsSync(dir); n++) dir = `${base}-${n}`;
  return dir;
}

function copyData(config: Config, target: string, full: boolean, structured: Uint8Array | null): BackupManifest {
  const left = leftOut(config, full);
  fs.cpSync(config.dataDir, target, {
    recursive: true,
    filter: (src) => {
      const rel = inside(config.dataDir, src);
      return !rel || !(left.some((l) => rel === l || rel.startsWith(`${l}/`)) || rel.endsWith('.tmp'));
    },
  });
  if (structured) fs.writeFileSync(path.join(target, STRUCTURED_DUMP), structured);
  const manifest: BackupManifest = { kind: 'erza-backup', version: 1, createdAt: new Date().toISOString(), source: config.dataDir, dataFormat: readDataFormat(config.dataDir), full, ...tally(target), left };
  fs.writeFileSync(path.join(target, MANIFEST), JSON.stringify(manifest, null, 2));
  return manifest;
}

export function readManifest(dir: string): BackupManifest | null {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8')) as BackupManifest;
    return m.kind === 'erza-backup' ? m : null;
  } catch { return null; }
}

// Oldest first beyond keep; only folders this command made, and never a safety copy from a restore.
export function pruneBackups(dir: string, keep: number): string[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((n) => n.startsWith(BACKUP) && readManifest(path.join(dir, n))).sort(); } catch { return []; }
  const gone = names.slice(0, Math.max(0, names.length - keep)).map((n) => path.join(dir, n));
  for (const d of gone) fs.rmSync(d, { recursive: true, force: true });
  return gone;
}

// structured: the embedded database's dump, taken by whoever holds it (the running server, or the folder when ERZA is stopped).
export function createBackup(config: Config, options: { out?: string; full?: boolean; structured?: Uint8Array | null } = {}): { dir: string; manifest: BackupManifest; pruned: string[] } {
  if (!fs.existsSync(config.dataDir)) throw new BackupError(`There is nothing to back up: ${config.dataDir} does not exist.`);
  const parent = path.resolve(options.out ?? config.backupDir);
  if (inside(config.dataDir, parent) !== null || parent === path.resolve(config.dataDir)) throw new BackupError('Backups cannot go inside the data folder they copy; choose a folder outside it (--out or ACC_BACKUP_DIR).');
  fs.mkdirSync(parent, { recursive: true });
  const dir = freeName(parent, BACKUP);
  const manifest = copyData(config, dir, options.full === true, options.structured ?? null);
  return { dir, manifest, pruned: options.out ? [] : pruneBackups(parent, config.backupKeep) };
}

// The caller makes sure the bridge is not running. What is replaced is kept whole as a dated safety copy.
export function restoreBackup(config: Pick<Config, 'dataDir' | 'backupDir'>, from: string): { safety: string | null; manifest: BackupManifest } {
  const source = path.resolve(from);
  const manifest = readManifest(source);
  if (!manifest) throw new BackupError(`${source} is not an ERZA backup: it has no ${MANIFEST} from npm run erza -- backup.`);
  if (manifest.dataFormat !== null && manifest.dataFormat > DATA_FORMAT) throw new BackupError(`This backup was made by a newer ERZA (data format ${manifest.dataFormat}); update ERZA before restoring it.`);
  if (inside(config.dataDir, source) !== null) throw new BackupError('The backup is inside the data folder it would replace; move it out first.');
  const side = freeName(path.dirname(path.resolve(config.dataDir)), RESTORING);
  try { fs.cpSync(source, side, { recursive: true, filter: (src) => path.resolve(src) !== path.join(source, MANIFEST) }); } catch (e) { fs.rmSync(side, { recursive: true, force: true }); throw e; }
  let safety: string | null = null;
  if (fs.existsSync(config.dataDir)) {
    fs.mkdirSync(config.backupDir, { recursive: true });
    safety = freeName(config.backupDir, SAFETY);
    try { fs.renameSync(config.dataDir, safety); } catch {
      // Another drive, or a file held open: copy, then remove what was copied.
      fs.cpSync(config.dataDir, safety, { recursive: true });
      fs.rmSync(config.dataDir, { recursive: true, force: true });
    }
  }
  try { fs.renameSync(side, config.dataDir); } catch (e) {
    fs.rmSync(side, { recursive: true, force: true });
    if (safety) { fs.rmSync(config.dataDir, { recursive: true, force: true }); try { fs.renameSync(safety, config.dataDir); } catch { fs.cpSync(safety, config.dataDir, { recursive: true }); } }
    throw e;
  }
  if (safety) fs.writeFileSync(path.join(safety, MANIFEST), JSON.stringify({ ...manifest, createdAt: new Date().toISOString(), source: config.dataDir, dataFormat: readDataFormat(safety), full: true, ...tally(safety), left: [] } satisfies BackupManifest, null, 2));
  return { safety, manifest };
}
