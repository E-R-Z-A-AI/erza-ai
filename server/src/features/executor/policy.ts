import type { Danger } from '../sessions/index.ts';
import type { ActionRequest, PolicyDecision } from './contract.ts';

export interface PolicyPorts {
  // The session's separate worktree; null when it has none, and then nothing runs.
  sandbox: string | null;
  unattended: boolean;
  // The session's mode is one that must not change anything.
  readOnly: boolean;
  // The real path when it lies inside the sandbox, links resolved, else null.
  contain: (root: string, base: string, target: string) => string | null;
  // The never-allowed floor and the protected places, as the interactive path reads them.
  screen: (tool: string, summary: string, detail: { command?: string; paths?: string[] }) => Danger | null;
  sensitive: (target: string) => boolean;
  // The session's data guard: why a call could send what the session has seen off this computer.
  data: (call: { command?: string; paths?: string[] }) => string | null;
  sink: (command: string) => string | null;
  // How commands are isolated from the owner's account: problem is null when the container sandbox is on and healthy.
  isolation: { mode: 'none' | 'docker'; problem: string | null };
  // The risk flags the task carries that the configuration treats as sensitive.
  risk: string[];
}

export function decide(req: ActionRequest, p: PolicyPorts): PolicyDecision {
  const deny = (...reasons: string[]): PolicyDecision => ({ decision: 'deny', reasons });
  if (!p.sandbox) return deny('This session has no separate git worktree (the project is not a git repository, or the limit of separate copies is reached), and ERZA does not run an unattended agent on the real project folder.');
  if (p.contain(p.sandbox, p.sandbox, req.cwd) === null) return deny(`The working folder ${req.cwd} is outside the session's worktree.`);

  if (p.readOnly) return deny('This session runs in a read-only mode, so the executor runs and writes nothing.');

  if (p.isolation.mode !== 'docker') return deny('An unattended run that can write needs the OS sandbox: set ACC_EXECUTOR_SANDBOX=docker. Without it commands would run as the owner and could reach the token file, the data folder and every repository.');
  if (p.isolation.problem) return deny(`The OS sandbox is on but not usable: ${p.isolation.problem}`);

  const human: string[] = [];
  if (req.kind === 'command') {
    if (!req.command.trim() || req.command.includes('\0')) return deny('The command is empty or malformed.');
    const found = p.screen('command', req.command, { command: req.command });
    if (found?.refuse) return deny(`ERZA never runs this: ${found.reason}.`);
    if (found) human.push(found.reason);
    const leak = p.data({ command: req.command });
    if (leak) return deny(leak);
    const sink = p.sink(req.command);
    if (sink && p.risk.length) human.push(`${sink} sends data off this computer, and the task is flagged: ${p.risk.join(', ')}`);
  } else {
    const target = p.contain(p.sandbox, req.cwd, req.path);
    if (target === null) return deny(`${req.path} is outside the session's worktree.`);
    if (p.sensitive(target) || p.sensitive(req.path)) return deny(`${req.path} holds credentials; ERZA never lets an agent write it.`);
    const found = p.screen('Write', req.path, { paths: [target] });
    if (found?.refuse) return deny(`ERZA never runs this: ${found.reason}.`);
    if (found) human.push(found.reason);
    const leak = p.data({ paths: [target] });
    if (leak) return deny(leak);
  }

  if (!human.length) return { decision: 'allow-in-sandbox', reasons: [] };
  return p.unattended ? deny(...human, 'unattended run: nobody to ask') : { decision: 'require-human', reasons: human };
}
