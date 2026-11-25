import type { EvidenceCommand, SessionEvent } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';

// Tool names the runtimes use for running a command: Claude's Bash and PowerShell, Codex's command execution.
export const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'command']);

export function shellCommands(events: SessionEvent[]): EvidenceCommand[] {
  const byId = new Map<string, EvidenceCommand>();
  const out: EvidenceCommand[] = [];
  const shells = new Set<string>();
  for (const e of events) {
    if (e.kind !== 'tool') continue;
    const id = `${e.turn}:${e.toolId}`;
    if (e.phase === 'call' && SHELL_TOOLS.has(e.name)) {
      const entry: EvidenceCommand = { command: redactSecrets(e.summary).text, state: 'running' };
      shells.add(id);
      out.push(entry);
      if (e.toolId) byId.set(id, entry);
    } else if (e.phase === 'result') {
      let entry = byId.get(id);
      if (!entry && SHELL_TOOLS.has(e.name) && !shells.has(id)) { entry = { command: redactSecrets(e.summary).text, state: 'running' }; out.push(entry); }
      if (entry) entry.state = e.isError ? 'failed' : 'done';
    }
  }
  return out;
}
