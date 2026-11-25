import path from 'node:path';
import { isolationDirProblem } from './isolation.ts';
import { fraction, int, type ConfigContext } from './parse.ts';

// Where a persona's own skills are copied for a session to read; outside the data folder, which a session can never read.
export const personaSkillsDirOf = (env: NodeJS.ProcessEnv, dataDir: string): string => env.ACC_PERSONA_SKILLS_DIR?.trim() || `${path.resolve(dataDir)}-persona-skills`;

export interface PersonasConfig {
  personaInstructionChars: number;
  personaLimit: number;
  personaCompiledChars: number;
  personaOverlayChars: number;
  personaItemChars: number;
  personaListItems: number;
  personaTests: number;
  personaTestChecks: number;
  personaTestPromptChars: number;
  personaTestReplyChars: number;
  personaJudgeThreshold: number;
  personaTryTurns: number;
  personaTryMaxTokens: number;
  personaTryTimeoutMs: number;
  personaModelCallsPerMinute: number;
  personaModelCallsPerDay: number;
  personaArabicShareMin: number;
  personaArabicShareMax: number;
  personaSkillsDir: string;
  personaOwnSkills: number;
  personaSkillChars: number;
  personaMemoryNotes: number;
}

export function personasConfig(env: NodeJS.ProcessEnv, { dataDir }: Pick<ConfigContext, 'dataDir'>): PersonasConfig {
  const personaSkillsDir = personaSkillsDirOf(env, dataDir);
  const problem = isolationDirProblem(personaSkillsDir, dataDir, 'ACC_PERSONA_SKILLS_DIR');
  if (problem) throw new Error(problem);
  return {
    personaInstructionChars: int(env, 'ACC_PERSONA_INSTRUCTION_CHARS', 16_000),
    personaLimit: int(env, 'ACC_PERSONA_LIMIT', 50),
    personaCompiledChars: int(env, 'ACC_PERSONA_COMPILED_CHARS', 24_000),
    personaOverlayChars: int(env, 'ACC_PERSONA_OVERLAY_CHARS', 2_000),
    personaItemChars: int(env, 'ACC_PERSONA_ITEM_CHARS', 80),
    personaListItems: int(env, 'ACC_PERSONA_LIST_ITEMS', 8),
    personaTests: int(env, 'ACC_PERSONA_TESTS', 12),
    personaTestChecks: int(env, 'ACC_PERSONA_TEST_CHECKS', 6),
    personaTestPromptChars: int(env, 'ACC_PERSONA_TEST_PROMPT_CHARS', 2_000),
    personaTestReplyChars: int(env, 'ACC_PERSONA_TEST_REPLY_CHARS', 8_000),
    personaJudgeThreshold: fraction(env, 'ACC_PERSONA_JUDGE_THRESHOLD', 0.7),
    personaTryTurns: int(env, 'ACC_PERSONA_TRY_TURNS', 12),
    personaTryMaxTokens: int(env, 'ACC_PERSONA_TRY_MAX_TOKENS', 800),
    personaTryTimeoutMs: int(env, 'ACC_PERSONA_TRY_TIMEOUT_MS', 60_000),
    personaModelCallsPerMinute: int(env, 'ACC_PERSONA_TRY_CALLS_PER_MINUTE', 20),
    personaModelCallsPerDay: int(env, 'ACC_PERSONA_TRY_CALLS_PER_DAY', 300),
    // Share of Arabic-script letters among all letters; to be calibrated.
    personaArabicShareMin: fraction(env, 'ACC_PERSONA_ARABIC_SHARE_MIN', 0.5),
    personaArabicShareMax: fraction(env, 'ACC_PERSONA_ARABIC_SHARE_MAX', 0.1),
    personaSkillsDir,
    personaOwnSkills: int(env, 'ACC_PERSONA_OWN_SKILLS', 8),
    personaSkillChars: int(env, 'ACC_PERSONA_SKILL_CHARS', 8_000),
    personaMemoryNotes: int(env, 'ACC_PERSONA_MEMORY_NOTES', 20),
  };
}
