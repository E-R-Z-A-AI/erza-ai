import fs from 'node:fs';
import { record } from './stdio-rpc.ts';

const UNSAFE_TOOL_PERMISSION = ['always-proceed', 'proceed-in-sandbox'];
const PRE_APPROVED = /^(command|unsandboxed)\(|^\*$/;

// Antigravity CLI takes its rules only from the person's own settings file, and a headless run cannot ask; so ERZA reads that file (never writes it) and refuses a run it would let act without asking.
export function agySettingsProblem(settings: unknown): string | null {
  const s = record(settings);
  if (UNSAFE_TOOL_PERMISSION.includes(String(s.toolPermission ?? ''))) return `toolPermission is "${String(s.toolPermission)}", which runs tools without asking`;
  if (s.agentMode === 'auto') return 'agentMode is "auto", which approves tools by itself';
  const allowed = record(s.permissions).allow;
  const shell = (Array.isArray(allowed) ? allowed : []).find((r) => typeof r === 'string' && PRE_APPROVED.test(r.trim()));
  return shell ? `permissions.allow holds "${String(shell)}", which approves commands without asking` : null;
}

export function readAgySettings(file: string): { problem: string | null } {
  let raw: string;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { problem: null } : { problem: `its settings file could not be read (${(e as Error).message})` }; }
  try { return { problem: agySettingsProblem(JSON.parse(raw)) }; } catch { return { problem: 'its settings file is not valid JSON, so ERZA cannot tell what it allows' }; }
}

// What a run reports as its permission mode in the init event; a mode that approves by itself stops the run.
export const agyModeUnsafe = (mode: string): boolean => /always|auto|yolo|skip|proceed/i.test(mode);
