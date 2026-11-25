import fs from 'node:fs';
import path from 'node:path';
import { writeAtomic } from '../server/src/shared/atomic-write.ts';

export interface WindowPlace { x?: number; y?: number; width: number; height: number }
// The shell's own file: deleting it loses nothing but the window's place and the remembered port.
export interface ShellState { port: number | null; window: WindowPlace | null; trayHintShown: boolean }

const FILE = 'state.json';
const isPort = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) < 65_536;
const isPlace = (v: unknown): v is WindowPlace => {
  const p = v as WindowPlace | null;
  return !!p && Number.isFinite(p.width) && Number.isFinite(p.height) && (p.x === undefined || Number.isFinite(p.x)) && (p.y === undefined || Number.isFinite(p.y));
};

export function readShellState(dir: string): ShellState {
  let raw: Partial<ShellState> = {};
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')) as Partial<ShellState>; } catch { /* first start, or an unreadable file: start from nothing */ }
  return { port: isPort(raw.port) ? raw.port : null, window: isPlace(raw.window) ? raw.window : null, trayHintShown: raw.trayHintShown === true };
}

export function writeShellState(dir: string, state: ShellState): void {
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(path.join(dir, FILE), JSON.stringify(state, null, 2));
}
