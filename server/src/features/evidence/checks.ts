import type { EvidenceCheck, EvidenceCommand, EvidenceFile } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { AddedLine, WorkingDiff } from './diff.ts';

export interface CheckInput {
  files: EvidenceFile[];
  commands: EvidenceCommand[];
  diff: WorkingDiff | null;
  watchPatterns: string[];
  diffLimitLines: number;
  shown: number;
}

function globToRegExp(pattern: string): RegExp {
  const body = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replaceAll('\0', '.*').replace(/\?/g, '[^/]');
  return new RegExp(`^${pattern.includes('/') ? '' : '(?:.*/)?'}${body}$`, 'i');
}

export function watched(paths: string[], patterns: string[]): string[] {
  const matchers = patterns.map(globToRegExp);
  return paths.filter((p) => matchers.some((m) => m.test(p)));
}

const listItems = (items: string[], shown: number) => (items.length > shown ? `${items.slice(0, shown).join(', ')} and ${items.length - shown} more` : items.join(', '));
// redactSecrets needs a key's BEGIN and END together; one added line holds only one of them.
const PRIVATE_KEY_LINE = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const secretLines = (added: AddedLine[]) => added.filter((l) => PRIVATE_KEY_LINE.test(l.text) || redactSecrets(l.text).redacted > 0).map((l) => `${l.path}:${l.line}`);

export function runChecks(input: CheckInput): EvidenceCheck[] {
  const { files, commands, diff, watchPatterns, diffLimitLines, shown } = input;
  const list = (items: string[]) => listItems(items, shown);
  const checks: EvidenceCheck[] = [];

  checks.push(files.length === 0
    ? { id: 'files', verdict: 'warn', reason: 'No file is attributed to this session: it wrote nothing the app could trace.' }
    : { id: 'files', verdict: 'pass', reason: `${files.length} file${files.length === 1 ? '' : 's'} attributed to this session.` });

  if (!diff) checks.push({ id: 'secrets', verdict: 'warn', reason: 'Added lines were not scanned: the project is not a git repository with a commit, and no restore point was taken when the session started.' });
  else {
    const hits = secretLines(diff.added);
    checks.push(hits.length ? { id: 'secrets', verdict: 'block', reason: `Possible secret in added lines at ${list(hits)}. Values are not shown.` }
      : diff.truncated ? { id: 'secrets', verdict: 'warn', reason: 'The diff was too large to scan completely; no secret found in the part read.' }
      : { id: 'secrets', verdict: 'pass', reason: 'No secret pattern in the added lines.' });
  }

  const sensitive = watched(files.map((f) => f.path), watchPatterns);
  checks.push(sensitive.length ? { id: 'config', verdict: 'warn', reason: `Lockfile or build configuration edited: ${list(sensitive)}.` }
    : { id: 'config', verdict: 'pass', reason: 'No lockfile or build configuration edited.' });

  const changed = files.reduce((n, f) => n + (f.added ?? 0) + (f.removed ?? 0), 0);
  checks.push(!diff ? { id: 'size', verdict: 'pass', reason: 'Diff size is unknown without git or a restore point.' }
    : changed > diffLimitLines ? { id: 'size', verdict: 'warn', reason: `${changed} lines changed, over the limit of ${diffLimitLines}.` }
    : { id: 'size', verdict: 'pass', reason: `${changed} lines changed.` });


  checks.push(commandsCheck(commands));

  return checks;
}

export function commandsCheck(commands: EvidenceCommand[]): EvidenceCheck {
  const failed = commands.filter((c) => c.state === 'failed').length;
  return !failed ? { id: 'commands', verdict: 'pass', reason: commands.length ? 'No command failed.' : 'The session ran no command.' }
    : commands.at(-1)?.state === 'failed' ? { id: 'commands', verdict: 'block', reason: `${failed} of ${commands.length} commands failed, including the last one.` }
    : { id: 'commands', verdict: 'warn', reason: `${failed} of ${commands.length} commands failed; the last one did not.` };
}
