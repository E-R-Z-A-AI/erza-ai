import type { ScopedValue } from '../../../../contracts/api.ts';

export type ExtraGroup = 'isolation' | 'triggers' | 'autonomy' | 'hostChecks' | 'unattendedWait' | 'privateHosts' | 'routing';

export const EXTRA_WORDS: Record<ExtraGroup, string> = {
  isolation: 'sandbox isolation folders read write paths network private docker codex unattended allow access',
  triggers: 'triggers webhook webhooks schedule schedules minute cron changes file card start workflows automatic run unattended',
  autonomy: 'how agents work here ask me automatic bypass while sandboxed approval approvals permissions without asking dangerous commands',
  hostChecks: 'check finished cards on this computer acceptance commands tests docker host checks run here in review',
  unattendedWait: 'requests in unattended runs wait for me inbox telegram blocked schedule approval',
  privateHosts: 'workflow steps on your network private addresses hosts localhost dev server home manifest browser',
  routing: 'routing models agents tier tiers which model picks cheapest strongest policy override',
};

const norm = (text: string) => text.toLowerCase();
const hit = (haystack: string, words: string) => !words || words.split(/\s+/).every((w) => norm(haystack).includes(w));

export const matchesExtra = (group: ExtraGroup, words: string) => hit(EXTRA_WORDS[group], words);
export const matchesRow = (row: ScopedValue, words: string) => hit(`${row.id} ${row.label} ${row.shown}`, words);
export const matchesTitle = (title: string, words: string) => hit(title, words);
