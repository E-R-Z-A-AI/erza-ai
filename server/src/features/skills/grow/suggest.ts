import { isActiveSession, type SessionRecord } from '../../../../../contracts/api.ts';
import type { Hold } from '../../../shared/rejections.ts';
import { isSlashCommand } from '../../../shared/text.ts';
import type { SkillLibrary } from '../library.ts';
import { digestOf } from './digest.ts';
import type { SkillGrowDismissed } from './dismissed.ts';
import { topMatch } from './match.ts';

export const attended = (r: SessionRecord) => !r.unattended && !r.scheduleId && !r.parentId;

// The first request names the job; a dismissed one is held back for later sessions that ask the same.
export function worthSuggesting(record: SessionRecord, enabledSkills: string[], deps: { library: SkillLibrary; dismissed: SkillGrowDismissed }): Hold {
  const { config } = deps.library;
  const no: Hold = { offer: false };
  if (!config.skillGrowSuggest || !attended(record) || record.status !== 'completed' || deps.dismissed.has(record.id)) return no;
  const d = digestOf(record);
  if (d.turns < config.skillGrowMinTurns && d.toolCalls < config.skillGrowMinToolCalls) return no;
  // A request that is a slash command ran a command or skill that already exists.
  if (isSlashCommand(d.prompts[0] ?? '')) return no;
  const covered = topMatch(deps.library, d.prompts.join('\n'), enabledSkills);
  return covered && covered.score >= config.skillGrowCoveredScore ? no : deps.dismissed.hold(record.id, d.prompts[0] ?? '');
}

export function undraftable(record: SessionRecord): string | null {
  if (isActiveSession(record.status)) return 'This session is still running. Save it as a skill once it has finished.';
  return digestOf(record).prompts.join('').trim() ? null : 'This session has nothing from you to learn from.';
}
