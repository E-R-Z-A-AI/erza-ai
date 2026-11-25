import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';

// What Store.writeJson leaves behind when the process dies between write and rename.
const LEFTOVER = /\.\d+\.[0-9a-f-]{36}\.tmp$/;

const entries = (dir: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

// Runs before any feature loads its state, so nothing here can be in use.
export function cleanupOnStart(config: Config): string[] {
  const notes: string[] = [];
  const skip = new Set([config.isolationDir, config.isolationLegacyDir, config.packsDir, config.mergedSkillsDir].map((d) => path.resolve(d)));
  const dirs = [config.dataDir, ...entries(config.dataDir).filter((e) => e.isDirectory()).map((e) => path.join(config.dataDir, e.name)).filter((d) => !skip.has(path.resolve(d)))];
  const temp = dirs.flatMap((dir) => entries(dir).filter((e) => e.isFile() && LEFTOVER.test(e.name)).map((e) => path.join(dir, e.name)));
  for (const file of temp) fs.rmSync(file, { force: true });
  if (temp.length) notes.push(`Removed ${temp.length} half-written file${temp.length === 1 ? '' : 's'} left by an earlier stop.`);

  const voice = entries(config.voiceTempDir).filter((e) => e.isFile());
  for (const e of voice) fs.rmSync(path.join(config.voiceTempDir, e.name), { force: true });
  if (voice.length) notes.push(`Removed ${voice.length} leftover voice recording${voice.length === 1 ? '' : 's'}.`);

  const removed = pruneSessionHistory(path.join(config.dataDir, 'sessions'), config.sessionHistoryLimit);
  if (removed) notes.push(`Removed the ${removed} oldest session histor${removed === 1 ? 'y' : 'ies'} beyond ACC_SESSION_HISTORY_LIMIT=${config.sessionHistoryLimit}.`);
  return notes;
}

// By file time, not content: reading thousands of histories only to sort them would slow every start.
export function pruneSessionHistory(dir: string, keep: number): number {
  const files = entries(dir).filter((e) => e.isFile() && e.name.endsWith('.json')).map((e) => {
    const file = path.join(dir, e.name);
    return { file, at: fs.statSync(file).mtimeMs };
  }).sort((a, b) => b.at - a.at);
  for (const { file } of files.slice(keep)) fs.rmSync(file, { force: true });
  return Math.max(0, files.length - keep);
}
