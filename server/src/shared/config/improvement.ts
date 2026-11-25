import { flag, int, list } from './parse.ts';

export interface ImprovementConfig {
  improvementCorrectionMin: number;
  improvementCorrectionCues: string[];
  improvementCorrectionChars: number;
  improvementEvidenceMax: number;
  improvementOpenMax: number;
  improvementTextChars: number;
  improvementReasonChars: number;
  improvementPreviewChars: number;
  improvementDataEnabled: boolean;
  improvementFailMin: number;
  improvementFailRuns: number;
  improvementSequenceSteps: number;
  improvementSequenceSessions: number;
  improvementSequenceScan: number;
  improvementDefinitionChars: number;
}

export function improvementConfig(env: NodeJS.ProcessEnv): ImprovementConfig {
  return {
    improvementCorrectionMin: int(env, 'ACC_IMPROVEMENT_CORRECTION_MIN', 2),
    improvementCorrectionCues: list(env.ACC_IMPROVEMENT_CORRECTION_CUES ?? "no,not that,don't,do not,stop,instead,wrong,i said,again,لا,ليس,خطأ,غلط,بدل,قلت لك"),
    improvementCorrectionChars: int(env, 'ACC_IMPROVEMENT_CORRECTION_CHARS', 200),
    improvementEvidenceMax: int(env, 'ACC_IMPROVEMENT_EVIDENCE_MAX', 5),
    improvementOpenMax: int(env, 'ACC_IMPROVEMENT_OPEN_MAX', 5),
    improvementTextChars: int(env, 'ACC_IMPROVEMENT_TEXT_CHARS', 8_000),
    improvementReasonChars: int(env, 'ACC_IMPROVEMENT_REASON_CHARS', 800),
    improvementPreviewChars: int(env, 'ACC_IMPROVEMENT_PREVIEW_CHARS', 400),
    improvementDataEnabled: flag(env, 'ACC_IMPROVEMENT_DATA_ENABLED', true),
    improvementFailMin: int(env, 'ACC_IMPROVEMENT_FAIL_MIN', 3, 2),
    improvementFailRuns: int(env, 'ACC_IMPROVEMENT_FAIL_RUNS', 20),
    improvementSequenceSteps: int(env, 'ACC_IMPROVEMENT_SEQUENCE_STEPS', 3, 2),
    improvementSequenceSessions: int(env, 'ACC_IMPROVEMENT_SEQUENCE_SESSIONS', 3, 2),
    improvementSequenceScan: int(env, 'ACC_IMPROVEMENT_SEQUENCE_SCAN', 200),
    improvementDefinitionChars: int(env, 'ACC_IMPROVEMENT_DEFINITION_CHARS', 40_000),
  };
}
