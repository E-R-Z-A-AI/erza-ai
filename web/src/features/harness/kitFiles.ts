import type { KitFile } from '../../../../contracts/api.ts';

// One plain line per known kit file or folder; first match wins, so narrow patterns come before wide ones.
const DESCRIBED: [RegExp, string][] = [
  [/^AGENTS\.md$/, 'The working rules every agent reads first.'],
  [/^CLAUDE\.md$/, 'Points Claude Code at the same working rules.'],
  [/^GEMINI\.md$/, 'Points Gemini at the same working rules.'],
  [/^\.agents$/, "The project's notes for agents: rules, work, decisions and open threads."],
  [/^\.agents\/ROUTER\.md$/, 'Tells an agent which notes to read for which part of the project.'],
  [/^\.agents\/INDEX\.md$/, 'A list of every note, so none gets lost.'],
  [/^\.agents\/HARNESS\.md$/, 'How the kit works in this project.'],
  [/^\.agents\/HANDOFF\.md$/, 'How one session leaves notes for the next.'],
  [/^\.agents\/MAINTENANCE\.md$/, 'Which notes to update when the code changes.'],
  [/^\.agents\/WRITING\.md$/, 'How notes here are written.'],
  [/^\.agents\/index\.generated\.json$/, 'A map of the notes, made by the kit. Never edited by hand.'],
  [/^\.agents\/harness$/, "The kit's settings for this project."],
  [/^\.agents\/harness\/scopes\.json$/, "The project's parts, and the build and test commands that check each one."],
  [/^\.agents\/harness\/context\.json$/, 'How much an agent may read before it starts, and when a note is old.'],
  [/^\.agents\/harness\/maintenance-rows\.ps1$/, 'Which notes belong to which code, and which files are protected.'],
  [/^\.agents\/tasks$/, 'One folder per piece of work: what it may change and how it is checked.'],
  [/^\.agents\/tasks\/_TEMPLATE(\/|$)/, 'The blank task new work starts from.'],
  [/^\.agents\/tasks\/(?:[^/]+\/)+contract\.json$/, 'The files this task may change, the commands that accept it, and the notes it must update. The task cannot edit it.'],
  [/^\.agents\/tasks\/(?:[^/]+\/)+CONTRACT\.md$/, 'What this task may change, and how it is accepted.'],
  [/^\.agents\/metrics$/, 'What the kit did, one line per event, kept on this machine only.'],
  [/^\.agents\/tasks\/(?:[^/]+\/)+PROMPT\.md$/, 'What the agent on this task was asked to do.'],
  [/^\.agents\/tasks\/(?:[^/]+\/)+REPORT\.md$/, 'What the agent did and found.'],
  [/^\.agents\/tasks\/(?:[^/]+\/)+CONTEXT\.md$/, 'What to read before working on this task.'],
  [/^\.agents\/tasks\/[^/]+$/, 'One piece of work.'],
  [/^\.agents\/decisions$/, 'Decisions made, and why.'],
  [/^\.agents\/handoff$/, 'Notes on open work, one per thread.'],
  [/^\.agents\/specs$/, 'What to build, written down before the work starts.'],
  [/^\.agents\/learn$/, 'Lessons learned along the way.'],
  [/^\.agents\/map$/, 'How the code is laid out.'],
  [/^\.agents\/modules$/, 'Notes on each part of the code.'],
  [/^\.agents\/briefs$/, 'Short briefs for a piece of work.'],
  [/^\.agents\/proposals$/, 'Ideas not decided yet.'],
  [/^\.agents\/evaluations$/, 'Comparisons and measurements.'],
  [/^\.agents\/archive$/, 'Old notes, kept for the record.'],
  [/(^|\/)README\.md$/, 'Explains this folder and what is in it.'],
  [/\/_TEMPLATE\.md$/, 'The blank page new entries start from.'],
  [/^\.claude$/, "Claude Code's part of the kit."],
  [/^\.claude\/settings\.json$/, "Turns the kit's guards on in Claude Code."],
  [/^\.claude\/harness-kit\.version$/, 'Which version of the kit is installed, and when.'],
  [/^\.claude\/commands$/, 'Commands you can type in a Claude Code session.'],
  [/^\.claude\/commands\/harness-init\.md$/, '/harness-init: an agent reads the project and fills in the kit.'],
  [/^\.claude\/commands\/harness-sync\.md$/, "/harness-sync: an agent brings the notes back in line with the code."],
  [/^\.claude\/hooks$/, 'The guards Claude Code runs around every edit and session.'],
  [/^\.codex$/, "Codex's part of the kit."],
  [/^\.codex\/hooks\.json$/, "Turns the kit's guards on in Codex, once you trust them there."],
  [/^\.codex\/hooks$/, 'The same guards, for Codex.'],
  [/hooks\/completion-gate\.ps1$/, 'Before a session ends, asks once for a recorded check of the code it changed.'],
  [/hooks\/guard-edits\.ps1$/, "Warns the agent before it edits a protected file or one outside its task's files."],
  [/hooks\/session-baseline\.ps1$/, 'Remembers what the code looked like when the session started.'],
  [/hooks\/run$/, 'Starts each guard with whichever shell this machine has.'],
  [/hooks\/guard-task-writes\.ps1$/, "Blocks an edit to a file outside the task's allowed files."],
  [/hooks\/guard-protected-paths\.ps1$/, 'Warns the agent before it edits a protected file.'],
  [/hooks\/session-brief\.ps1$/, 'Tells each new session what is open before it starts.'],
  [/hooks\/remind-maintenance\.ps1$/, 'After an edit, names the notes that edit makes out of date.'],
  [/hooks\/require-maintenance\.ps1$/, 'Before a session ends, checks that those notes were updated.'],
  [/hooks\/session-ledger\.ps1$/, 'Keeps track of which files each session changed.'],
  [/hooks\/(maintenance-map|edit-paths)\.ps1$/, 'A helper the guards share.'],
  [/^\.claude\/scripts$/, "The kit's engine: its checks, report and task tools."],
  [/^\.claude\/scripts\//, "Part of the kit's engine."],
  [/^\.claude\/skills(\/harness-kit)?$/, 'The steps an agent follows to set up and look after the kit.'],
  [/^\.claude\/skills\/harness-kit\//, 'Part of the steps an agent follows to set up and look after the kit.'],
];

export const OWN = 'Added by this project.';

export const explain = (path: string): string => DESCRIBED.find(([pattern]) => pattern.test(path))?.[1] ?? OWN;

export interface KitNode { name: string; path: string; file: KitFile | null; children: KitNode[] }

// Folders first, then files, each by name, as a file browser lists them.
export function kitTree(files: KitFile[]): KitNode[] {
  const root: KitNode = { name: '', path: '', file: null, children: [] };
  for (const f of files) {
    let at = root;
    const parts = f.path.split('/');
    parts.forEach((name, i) => {
      const path = parts.slice(0, i + 1).join('/');
      let next = at.children.find((c) => c.name === name);
      if (!next) { next = { name, path, file: null, children: [] }; at.children.push(next); }
      if (i === parts.length - 1) next.file = f;
      at = next;
    });
  }
  const order = (nodes: KitNode[]): KitNode[] => nodes
    .map((n) => ({ ...n, children: order(n.children) }))
    .sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name));
  return order(root.children);
}

export type KitFileView = 'markdown' | 'code';
export const viewOf = (path: string): KitFileView => (/\.md$/i.test(path) ? 'markdown' : 'code');
