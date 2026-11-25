import path from 'node:path';
import type { EvidenceCheck, EvidenceCommand } from '../../../../contracts/api.ts';

const SCRIPT = /(^|[\s;&|])(python3?|py|node|tsx|deno|bun|Rscript|ruby|pwsh|powershell|bash|sh)(\.exe)?\s|\.(py|js|mjs|ts|r|ps1|sh)\b/i;

// Nothing is re-run here: that would execute code. Each output is paired with the command that produced it.
export function dataOutputsCheck(files: string[], commands: EvidenceCommand[], opts: { extensions: string[]; general: boolean; shown: number }): { check: EvidenceCheck | null; outputs: number } {
  const outputs = files.filter((f) => opts.extensions.includes(path.extname(f).toLowerCase()));
  const scripts = commands.filter((c) => SCRIPT.test(c.command));
  const producer = (file: string) => scripts.findLast((c) => c.command.includes(path.basename(file)));
  const paired = outputs.map((f) => ({ file: f, command: producer(f) }));
  const matched = paired.filter((p) => p.command);
  const loose = paired.length - matched.length;
  if (!outputs.length || (!opts.general && !matched.length)) return { check: null, outputs: 0 };
  if (!scripts.length) return { check: { id: 'data', verdict: 'warn', reason: `${outputs.length} data file${outputs.length === 1 ? '' : 's'} written and no script ran, so the numbers came from the agent's text and are unverified.` }, outputs: outputs.length };
  const lines = matched.slice(0, opts.shown).map((p) => `${p.file} by \`${p.command!.command}\``);
  const more = matched.length > opts.shown ? ` and ${matched.length - opts.shown} more` : '';
  const rest = loose ? ` ${loose} file${loose === 1 ? ' is' : 's are'} named by no command (last script: \`${scripts.at(-1)!.command}\`).` : '';
  return { check: { id: 'data', verdict: 'warn', reason: `Re-run to verify, not run automatically: ${lines.join('; ')}${more}.${rest}` }, outputs: outputs.length };
}
