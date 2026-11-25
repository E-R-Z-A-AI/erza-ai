import { count, share } from '../figures.ts';
import { rows, sum, type SectionSpec } from '../slice.ts';

const GATES = ['doctor', 'tasks-check', 'handoff-validate', 'check-index', 'verify-execute'];
const FAILED = ['failed', 'error', 'timeout'];

export const approvalsSection: SectionSpec = {
  id: 'approvals', title: 'Approvals', question: 'What agents asked you, what was settled without you, and where you allowed a danger anyway.',
  read: (s) => {
    const all = s.sessions.flatMap((f) => f.approvals);
    const asked = all.filter((a) => a.asked);
    const yours = asked.filter((a) => a.by === 'person');
    return [
      count('decided', 'Requests decided', all.length),
      share('asked', 'Asked of you', asked.length, all.length),
      share('rule', 'Settled by a command rule', all.filter((a) => a.by === 'rule').length, all.length),
      share('policy', "Settled by the project's policy", all.filter((a) => a.by === 'policy').length, all.length),
      share('denied', 'Denied by you', yours.filter((a) => !a.allowed).length, yours.length, 'Of the requests you answered.'),
      share('expired', 'No answer in time', asked.filter((a) => a.expired).length, asked.length),
      count('danger-allowed', 'Danger flags you allowed anyway', yours.filter((a) => a.dangerous && a.allowed).length),
      count('danger-unasked', 'Dangerous commands run without asking', rows(s, 'dangerous command ran without asking').length, 'In chats started with approvals bypassed.'),
    ];
  },
  gaps: () => [],
};

export const restoreSection: SectionSpec = {
  id: 'restore', title: 'Restore points', question: 'How often a restore point was taken and how often you went back.',
  read: (s) => {
    const back = rows(s, 'went back', 'went back in part');
    return [
      count('taken', 'Restore points taken', s.points.filter((p) => p.kind === 'turn').length, 'Counts the points still kept; older ones are pruned.'),
      count('went-back', 'Times you went back', back.length),
      count('in-part', 'Went back only in part', rows(s, 'went back in part').length),
      count('refused', 'Going back refused', rows(s, 'going back refused').length),
    ];
  },
  gaps: () => [{ label: 'Whether going back fixed the problem', reason: 'Nothing records what happened after a restore.' }],
};

export const verificationSection: SectionSpec = {
  id: 'verification', title: 'Checks and the kit', question: 'Whether changed code was checked, and how the kit gates and guards fared.',
  read: (s) => {
    const software = s.sessions.filter((f) => s.software.has(f.projectId));
    const ops = rows(s, 'operation finished').filter((r) => GATES.includes(r.detail.split(':')[0]));
    const kitRuns = sum(s.sessions.map((f) => f.kitRuns));
    return [
      share('unchecked', 'Changed and not checked', software.filter((f) => f.unchecked).length, software.length, 'Software projects only: code changed and no test, build or lint ran after.'),
      share('failed-command', 'Ended with a failing command', s.sessions.filter((f) => f.failedCommand).length, s.sessions.length),
      count('gates', 'Kit gates run from ERZA', ops.length, 'doctor, tasks-check, handoff-validate, check-index and verify-execute.'),
      share('gates-passed', 'Kit gates passed', ops.filter((r) => r.outcome === 'passed').length, ops.length),
      share('gates-failed', 'Kit gates failed', ops.filter((r) => FAILED.includes(r.outcome)).length, ops.length),
      share('agent-kit-failed', 'Kit commands agents ran that failed', sum(s.sessions.map((f) => f.kitFailed)), kitRuns, 'Shell commands naming workflow.ps1.'),
      count('guard-blocks', 'Guard blocks', sum(s.sessions.map((f) => f.hookBlocks)), 'A hook refused an edit or a command.'),
    ];
  },
  gaps: () => [{ label: 'Guard blocks in Codex chats', reason: 'Codex reports no hook activity to ERZA, so only Claude chats are counted.' }],
};
