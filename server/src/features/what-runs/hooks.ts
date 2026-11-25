import type { RunKind } from '../../../../contracts/api.ts';

export interface RawEntry { kind: RunKind; detail: string; runs: string }

type Loose = Record<string, unknown>;
const record = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function whatItRuns(hook: Loose): string {
  if (typeof hook.command === 'string') return [hook.command, ...texts(hook.args)].join(' ');
  if (typeof hook.url === 'string') return hook.url;
  if (typeof hook.prompt === 'string') return `a prompt: ${hook.prompt}`;
  return `a ${typeof hook.type === 'string' ? hook.type : 'hook'} entry ERZA does not recognise`;
}

// Every other key of a Claude Code settings file: allowed tools, environment, helper commands, plugins. Each changes what the runtime does without asking.
export function settingEntries(json: Loose): RawEntry[] {
  return Object.entries(json).filter(([key]) => key !== 'hooks' && key !== '$schema').map(([key, value]) => ({ kind: 'setting', detail: key, runs: JSON.stringify(value) }));
}

// The hooks table Claude Code (settings.json) and Codex (hooks.json) share: event, then groups with a matcher and hooks.
export function hookEntries(json: Loose): RawEntry[] | string {
  if (json.hooks === undefined) return [];
  if (!json.hooks || typeof json.hooks !== 'object' || Array.isArray(json.hooks)) return 'hooks is not an object';
  const out: RawEntry[] = [];
  for (const [event, groups] of Object.entries(json.hooks)) {
    if (!Array.isArray(groups)) return `hooks.${event} is not a list`;
    for (const group of groups.map(record)) {
      const matcher = typeof group.matcher === 'string' && group.matcher ? ` on ${group.matcher}` : '';
      for (const hook of Array.isArray(group.hooks) ? group.hooks.map(record) : [group]) out.push({ kind: 'hook', detail: `${event}${matcher}`, runs: whatItRuns(hook) });
    }
  }
  return out;
}
