import { describe, expect, it } from 'vitest';
import { cer, latinKept, runs, wer } from '../../scripts/voice-bench-metrics.ts';
import { cleanTranscript } from '../../server/src/features/voice/cleanup.ts';
import { forArabicVoice } from '../../server/src/features/voice/tts.ts';
import { converse } from '../../web/src/features/voice/conversation.ts';
import { rms } from '../../web/src/features/voice/level.ts';
import { silenceDetector } from '../../web/src/features/voice/silence.ts';
import { isStopPhrase } from '../../web/src/features/voice/stopPhrase.ts';

describe('silence detector', () => {
  const feed = (d: ReturnType<typeof silenceDetector>, levels: number[], step = 50) => levels.map((l, i) => d.push(l, i * step));
  const opts = { level: 0.02, silenceMs: 500, noSpeechMs: 1_000 };

  it('stops after speech is followed by a pause, not before', () => {
    const v = feed(silenceDetector(opts), [...Array(10).fill(0.1), ...Array(15).fill(0.001)]);
    expect(v.indexOf('stop')).toBeGreaterThan(10);
    expect(v.slice(0, 10).every((x) => x === 'listening')).toBe(true);
  });

  it('gives up when nobody speaks, and ignores a click', () => {
    expect(feed(silenceDetector(opts), Array(30).fill(0.001))).toContain('nothing');
    expect(feed(silenceDetector(opts), [0.001, 0.2, 0.001, ...Array(40).fill(0.001)])).not.toContain('stop');
  });

  it('measures loudness as root mean square', () => {
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
  });
});

describe('stop phrase', () => {
  const phrases = ['stop', 'stop listening', 'خلص', 'خلاص', 'وقف'];
  it('matches a short utterance that is only the phrase', () => {
    for (const said of ['Stop.', 'stop listening', 'خلص', 'خلاص يا ايرزا', 'ok stop']) expect(isStopPhrase(said, phrases)).toBe(true);
  });
  it('leaves real requests alone', () => {
    for (const said of ['stop the server and run tests', 'خلص الشغل على branch', 'commit this', '']) expect(isStopPhrase(said, phrases)).toBe(false);
  });
});

describe('hands-free conversation', () => {
  const run = (heard: (string | null)[], idleRounds = 2) => {
    const asked: string[] = [];
    const queue = [...heard];
    const controller = new AbortController();
    const result = converse({
      idleRounds, isStop: (t) => t === 'stop',
      listen: async () => (queue.length ? queue.shift()! : (controller.abort(), null)),
      reply: async (t) => { asked.push(t); },
    }, controller.signal);
    return { asked, result };
  };
  it('asks each thing said, then ends on the stop phrase without asking it', async () => {
    const r = run(['one', 'two', 'stop', 'never']);
    expect(await r.result).toBe('stopped');
    expect(r.asked).toEqual(['one', 'two']);
  });
  it('ends after the allowed rounds of silence, and resets the count when someone speaks', async () => {
    expect(await run([null, null]).result).toBe('quiet');
    expect(await run([null, 'hi', null, 'stop']).result).toBe('stopped');
  });
  it('ends when aborted', async () => {
    expect(await run(['a']).result).toBe('ended');
  });
});

describe('transcript cleanup', () => {
  it('drops markers and invented sign-offs, collapses loops and spacing', () => {
    expect(cleanTranscript('[BLANK_AUDIO] اعمل commit  (music)')).toBe('اعمل commit');
    expect(cleanTranscript('شكرا على المشاهدة')).toBe('');
    expect(cleanTranscript('موسيقى')).toBe('');
    expect(cleanTranscript('Music.')).toBe('');
    expect(cleanTranscript('شغّل موسيقى هادئة')).toBe('شغّل موسيقى هادئة');
    expect(cleanTranscript('no no no no no go ,')).toBe('no go,');
  });
});

describe('speech for the Arabic voice', () => {
  it('writes known English words as they sound, case-insensitively, and leaves others', () => {
    expect(forArabicVoice('اعمل Commit على branch و Zebra', { commit: 'كوميت', branch: 'برانش' })).toBe('اعمل كوميت على برانش و Zebra');
  });
});

describe('voice benchmark metrics', () => {
  it('scores words and characters after normalizing Arabic spelling and punctuation', () => {
    expect(wer('بدي أعمل commit', 'بدي اعمل commit.')).toBe(0);
    expect(wer('a b c d', 'a x c d')).toBe(0.25);
    expect(cer('abcd', 'abxd')).toBe(0.25);
    expect(latinKept('اعمل commit و push', 'اعمل كوميت و push')).toEqual({ kept: 1, total: 2 });
    expect(runs('اعمل commit للـ branch جديد').map((r) => r.lang)).toEqual(['ar', 'en', 'ar', 'en', 'ar']);
  });
});
