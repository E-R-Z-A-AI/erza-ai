import { describe, expect, it } from 'vitest';
import { echoesPrompt } from '../../server/src/features/voice/routes.ts';
import { silenceDetector } from '../../web/src/features/voice/silence.ts';

const PROMPT = 'تمام، اعمل commit وبعدين push على الـ branch. شغّل الـ worktree من ERZA، وخلّي Claude أو Codex يراجع الـ git diff.';

describe('a silent recording', () => {
  it('is not heard when the level never rises', () => {
    const d = silenceDetector({ level: 0.015, silenceMs: 1500, noSpeechMs: 8000 });
    for (let t = 0; t <= 3000; t += 50) d.push(0.002, t);
    expect(d.heard()).toBe(false);
  });
  it('is heard once there was speech', () => {
    const d = silenceDetector({ level: 0.015, silenceMs: 1500, noSpeechMs: 8000 });
    for (let t = 0; t <= 600; t += 50) d.push(0.1, t);
    expect(d.heard()).toBe(true);
  });
});

describe('a transcript that only repeats the prompt', () => {
  it('is dropped when two or more words come from the prompt', () => {
    expect(echoesPrompt('شغّل الـ', PROMPT)).toBe(true);
    expect(echoesPrompt('commit وبعدين push', PROMPT)).toBe(true);
  });
  it('is kept when it is one word or says something else', () => {
    expect(echoesPrompt('push', PROMPT)).toBe(false);
    expect(echoesPrompt('مرحبا هل يمكنك فهمي', PROMPT)).toBe(false);
  });
});
