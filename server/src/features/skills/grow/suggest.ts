import { isActiveSession, type SessionRecord } from '../../../../../contracts/api.ts';
import type { Hold } from '../../../shared/rejections.ts';
import { clip, isSlashCommand, plural } from '../../../shared/text.ts';
import type { SkillLibrary } from '../library.ts';
import { digestOf } from './digest.ts';
import type { SkillGrowDismissed } from './dismissed.ts';
import { topMatch } from './match.ts';
import { timesAsked } from './recurrence.ts';

export const attended = (r: SessionRecord) => !r.unattended && !r.scheduleId && !r.parentId;

// The first request names the job; a dismissed one is held back for later sessions that ask the same.
export type Offer = Hold & { why?: string };

// A skill is for a recurring kind of job: the same kind of request must have been finished enough times lately.
export function worthSuggesting(record: SessionRecord, enabledSkills: string[], deps: { library: SkillLibrary; dismissed: SkillGrowDismissed; recent: () => SessionRecord[] }): Offer {
  const { config } = deps.library;
  const no: Offer = { offer: false };
  if (!config.skillGrowSuggest || !attended(record) || record.status !== 'completed' || deps.dismissed.has(record.id)) return no;
  const d = digestOf(record);
  if (d.turns < config.skillGrowMinTurns && d.toolCalls < config.skillGrowMinToolCalls) return no;
  // A request that is a slash command ran a command or skill that already exists.
  if (isSlashCommand(d.prompts[0] ?? '')) return no;
  const covered = topMatch(deps.library, d.prompts.join('\n'), enabledSkills);
  if (covered && covered.score >= config.skillGrowCoveredScore) return no;
  const days = config.skillGrowRecurDays;
  const times = timesAsked(record, deps.recent(), (r) => attended(r) && r.status === 'completed', { min: config.skillGrowRecurMin, days, similarity: config.skillGrowRecurSimilarity });
  if (times < config.skillGrowRecurMin) return no;
  const hold = deps.dismissed.hold(record.id, d.prompts[0] ?? '');
  return hold.offer ? { ...hold, why: `You asked for this kind of thing ${plural(times, 'time')} in the last ${plural(days, 'day')}: "${clip(d.prompts[0] ?? '', 80)}".` } : hold;
}

export function undraftable(record: SessionRecord): string | null {
  if (isActiveSession(record.status)) return 'This session is still running. Save it as a skill once it has finished.';
  return digestOf(record).prompts.join('').trim() ? null : 'This session has nothing from you to learn from.';
}
