import { int, list } from './parse.ts';

export interface ImprovementConfig {
  improvementCorrectionMin: number;
  improvementCorrectionCues: string[];
  improvementCorrectionChars: number;
  improvementEvidenceMax: number;
  improvementOpenMax: number;
  improvementTextChars: number;
  improvementReasonChars: number;
  improvementPreviewChars: number;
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
  };
}
