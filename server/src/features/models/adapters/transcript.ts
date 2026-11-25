import type { TranscriptSegment } from '../types.ts';

// OpenAI's verbose_json and diarized_json and whisper.cpp's verbose_json share this shape; times are in seconds.
export interface VerboseTranscript { text?: string; language?: string; duration?: number; segments?: { start?: number; end?: number; text?: string; speaker?: string }[] }

// whisper.cpp marks a speaker it could not tell apart as "?".
const speakerOf = (label: string | undefined) => (label && label !== '?' ? label : null);

// whisper.cpp starts each line with "(speaker N)" or "(speaker ?)" when asked to diarize, even when it cannot tell anyone apart.
const SPEAKER_TAG = /^\s*\(speaker [^)]*\)\s*/gim;

export function fromVerbose(body: VerboseTranscript): { text: string; segments: TranscriptSegment[]; language: string | null } {
  const language = body.language || null;
  const text = (body.text ?? '').replace(SPEAKER_TAG, '').replace(/\s*\n\s*/g, ' ').trim();
  const segments = (body.segments ?? []).map((s) => ({
    startMs: Math.round((s.start ?? 0) * 1000), endMs: Math.round((s.end ?? 0) * 1000), speaker: speakerOf(s.speaker), text: (s.text ?? '').trim(),
  }));
  // whisper.cpp prefixes each line of the top-level text with "(speaker N)" when diarizing.
  if (segments.some((s) => s.speaker)) return { text: segments.map((s) => s.text).join(' '), segments, language };
  if (segments.length === 0 && text) return { text, segments: [{ startMs: 0, endMs: Math.round((body.duration ?? 0) * 1000), speaker: null, text }], language };
  return { text: text || segments.map((s) => s.text).join(' '), segments, language };
}
