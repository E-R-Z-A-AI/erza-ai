import { TRIAL_READINGS, TRIAL_READING_FACTS, type TrialReading, type TrialReadingFact } from '../../../../contracts/api.ts';
import { int, fraction, list } from './parse.ts';

export interface DashboardConfig {
  homeUsageDays: number;
  dashboardEvidenceDays: number;
  dashboardProfileStaleDays: number;
  dashboardBriefDays: number;
  dashboardTop: number;
  dashboardSeries: number;
  dashboardDrillRows: number;
  dashboardCommandChars: number;
  dashboardScheduleRuns: number;
  // The field trial page; off removes the page and its routes.
  trialEnabled: boolean;
  trialMinCount: number;
  trialNoteChars: number;
  trialWaitingShown: number;
  trialNotesShown: number;
  trialUndoMinutes: number;
  trialRedoMinutes: number;
  trialRedoSimilarity: number;
  trialRedoMinWords: number;
  trialFollowUpSeconds: number;
  trialCostFactor: number;
  trialWorkLeftPhrases: string[];
  trialQuoteChars: number;
  // First fact present in this order sets the reading; none present reads as useful.
  trialReadingRules: { fact: TrialReadingFact; reading: TrialReading }[];
  trialReadingMinMarks: number;
  trialReadingPoorShare: number;
  trialCheckedShown: number;
}

const TRIAL_WORK_LEFT = "not verified,not been verified,not tested,untested,didn't run,did not run,didn't test,did not test,haven't run,have not run,haven't tested,have not tested,couldn't,could not,unable to,not able to,wasn't able,no change was made,no changes were made,no change made,skipped,left to do,still need,still to do,todo,not finished,not done,لم أتحقق,لم يتم التحقق,لم أختبر,لم أتمكن,لم يكتمل,لم أشغل,لم أجرب,ما تحققت,ما جربت,ما قدرت,ما شغلت,ما اختبرت,ما لقيت,غير مختبر,تخطيت";
const TRIAL_READING_RULES = 'undone=wasted,redone=wasted,failed=wasted,interrupted=wasted,cancelled=mixed,limited=mixed,failing-command=mixed,unchecked=mixed,work-left=mixed,follow-up=mixed,denied=mixed';

function readingRules(raw: string): { fact: TrialReadingFact; reading: TrialReading }[] {
  return list(raw).map((pair) => {
    const [fact, reading] = pair.split('=').map((v) => v.trim());
    if (!(TRIAL_READING_FACTS as readonly string[]).includes(fact) || !(TRIAL_READINGS as readonly string[]).includes(reading)) {
      throw new Error(`ACC_TRIAL_READING_RULES must be fact=reading pairs, facts from ${TRIAL_READING_FACTS.join(', ')} and readings from ${TRIAL_READINGS.join(', ')}, got '${pair}'`);
    }
    return { fact: fact as TrialReadingFact, reading: reading as TrialReading };
  });
}


export function dashboardConfig(env: NodeJS.ProcessEnv): DashboardConfig {
  return {
    homeUsageDays: int(env, 'ACC_HOME_USAGE_DAYS', 7),
    dashboardEvidenceDays: int(env, 'ACC_DASHBOARD_EVIDENCE_DAYS', 7),
    dashboardProfileStaleDays: int(env, 'ACC_DASHBOARD_PROFILE_STALE_DAYS', 90),
    dashboardBriefDays: int(env, 'ACC_DASHBOARD_BRIEF_DAYS', 1),
    dashboardTop: int(env, 'ACC_DASHBOARD_TOP', 6),
    dashboardSeries: int(env, 'ACC_DASHBOARD_SERIES', 4),
    dashboardDrillRows: int(env, 'ACC_DASHBOARD_DRILL_ROWS', 40),
    dashboardCommandChars: int(env, 'ACC_DASHBOARD_COMMAND_CHARS', 120),
    dashboardScheduleRuns: int(env, 'ACC_DASHBOARD_SCHEDULE_RUNS', 14),
    trialEnabled: env.ACC_TRIAL !== '0',
    trialMinCount: int(env, 'ACC_TRIAL_MIN_COUNT', 10),
    trialNoteChars: int(env, 'ACC_TRIAL_NOTE_CHARS', 280),
    trialWaitingShown: int(env, 'ACC_TRIAL_WAITING_SHOWN', 8),
    trialNotesShown: int(env, 'ACC_TRIAL_NOTES_SHOWN', 8),
    trialUndoMinutes: int(env, 'ACC_TRIAL_UNDO_MINUTES', 1440),
    trialRedoMinutes: int(env, 'ACC_TRIAL_REDO_MINUTES', 2880),
    trialRedoSimilarity: fraction(env, 'ACC_TRIAL_REDO_SIMILARITY', 0.6),
    trialRedoMinWords: int(env, 'ACC_TRIAL_REDO_MIN_WORDS', 3),
    trialFollowUpSeconds: int(env, 'ACC_TRIAL_FOLLOW_UP_SECONDS', 180),
    trialCostFactor: fraction(env, 'ACC_TRIAL_COST_FACTOR', 3),
    trialWorkLeftPhrases: list(env.ACC_TRIAL_WORK_LEFT_PHRASES || TRIAL_WORK_LEFT).map((w) => w.toLowerCase()),
    trialQuoteChars: int(env, 'ACC_TRIAL_QUOTE_CHARS', 80),
    trialReadingRules: readingRules(env.ACC_TRIAL_READING_RULES || TRIAL_READING_RULES),
    trialReadingMinMarks: int(env, 'ACC_TRIAL_READING_MIN_MARKS', 10),
    trialReadingPoorShare: fraction(env, 'ACC_TRIAL_READING_POOR_SHARE', 0.7),
    trialCheckedShown: int(env, 'ACC_TRIAL_CHECKED_SHOWN', 12),
  };
}
