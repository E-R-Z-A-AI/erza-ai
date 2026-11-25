import { describe, expect, it } from 'vitest';
import { fromVerbose } from '../../server/src/features/models/adapters/transcript.ts';

describe('the text of a transcript', () => {
  it('drops whisper.cpp speaker tags and line breaks it adds when it cannot tell speakers apart', () => {
    const t = fromVerbose({ text: '(speaker ?) Please open the project overview and show me the failing\n(speaker ?) checks.', segments: [{ start: 0, end: 2.8, text: 'Please open the project overview and show me the failing', speaker: '?' }, { start: 2.8, end: 3.4, text: 'checks.', speaker: '?' }] });
    expect(t.text).toBe('Please open the project overview and show me the failing checks.');
  });
  it('keeps plain text as it is', () => {
    expect(fromVerbose({ text: ' Hello there. ' }).text).toBe('Hello there.');
  });
});
