import type { ImprovementProposal } from '../../../../contracts/improvement.ts';
import { skillOpenedAt, type SessionRecord, type TrialSessionMark } from '../../../../contracts/api.ts';
import { clip } from '../../shared/text.ts';

export interface CandidateRules { improvementCorrectionMin: number; improvementCorrectionCues: string[]; improvementCorrectionChars: number; improvementEvidenceMax: number }
export interface Candidate { target: ImprovementProposal['target']; evidence: ImprovementProposal['evidence'] }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A cue made of letters must stand alone as a word; an Arabic cue has no case or spacing to lean on, so it matches inside the text.
function cueTester(cues: string[]): (text: string) => boolean {
  const parts = cues.map((c) => (/^[\p{Script=Latin}\s']+$/u.test(c) ? `(?<![\\p{L}])${escape(c)}(?![\\p{L}])` : escape(c)));
  const re = new RegExp(parts.join('|'), 'iu');
  return (text) => parts.length > 0 && re.test(text);
}

// What a finished session shows about the one thing it ran on: a persona's instructions, or a skill the agent opened.
// A mark of "wasted" or "partly", or the person correcting the agent again and again, is the evidence.
export function findCandidate(record: SessionRecord, mark: TrialSessionMark | null, rules: CandidateRules): Candidate | null {
  const target: Candidate['target'] | null = record.persona
    ? { kind: 'persona-instructions', personaId: record.persona.id }
    : (() => { const skill = record.capabilities?.skills.find((s) => s.path && skillOpenedAt(record.events, s.path)); return skill ? { kind: 'skill' as const, skillId: skill.id } : null; })();
  if (!target) return null;
  const corrects = cueTester(rules.improvementCorrectionCues);
  const prompts = record.events.filter((e): e is Extract<typeof e, { kind: 'prompt' }> => e.kind === 'prompt').slice(1);
  const corrections = prompts.filter((e) => corrects(e.text));
  const marked = mark !== null && mark.mark !== 'useful';
  if (!marked && corrections.length < rules.improvementCorrectionMin) return null;
  const evidence = [
    ...(marked ? [{ sessionId: record.id, note: `You marked this session "${mark.mark}"${mark.note ? `: ${mark.note}` : '.'}` }] : []),
    ...corrections.map((e) => ({ sessionId: record.id, note: `You said: ${clip(e.text.replace(/\s+/g, ' ').trim(), rules.improvementCorrectionChars)}` })),
  ].slice(0, rules.improvementEvidenceMax);
  return { target, evidence };
}
