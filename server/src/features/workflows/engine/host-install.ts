const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '') || '.';

// Every accept* list of strings in contract.json: those are the commands the host runs.
function acceptCommands(contractJson: string | null): string[] {
  try {
    const raw = JSON.parse((contractJson ?? '{}').replace(/^﻿/, '')) as Record<string, unknown>;
    return Object.entries(raw).filter(([k, v]) => k.startsWith('accept') && Array.isArray(v)).flatMap(([, v]) => (v as unknown[]).filter((x): x is string => typeof x === 'string'));
  } catch { return []; }
}

export interface InstallStep { name: string; command: string; workingDirectory: string }

// Only commands the owner declared with operation "install" in scopes.json; the task's own text just picks which ones.
export function installSteps(scopesJson: string | null, contractJson: string | null, writes: string[]): InstallStep[] {
  let commands: unknown;
  try { commands = (JSON.parse((scopesJson ?? '{}').replace(/^﻿/, '')) as { commands?: unknown }).commands; } catch { return []; }
  if (!commands || typeof commands !== 'object') return [];
  const text = acceptCommands(contractJson).join(' ').replace(/\\/g, '/');
  const touched = writes.map(norm);
  const steps: InstallStep[] = [];
  for (const [name, c] of Object.entries(commands as Record<string, { operation?: unknown; command?: unknown; workingDirectory?: unknown }>)) {
    if (c?.operation !== 'install' || typeof c.command !== 'string' || !c.command.trim()) continue;
    const dir = norm(typeof c.workingDirectory === 'string' ? c.workingDirectory : '.');
    if (dir.split('/').includes('..') || /^([a-z]:|\/)/i.test(dir)) continue;
    if (dir === '.' || text.includes(dir) || touched.some((w) => w === dir || w.startsWith(`${dir}/`))) steps.push({ name, command: c.command.trim(), workingDirectory: dir });
  }
  return steps;
}
