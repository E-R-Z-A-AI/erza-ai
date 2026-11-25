import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTelegramLines, telegramChannel } from '../../server/src/features/export/channels/telegram.ts';
import { pinBot } from '../../server/src/features/workflows/standalone/channels/telegram/pin.ts';
import { parts } from '../../server/src/features/workflows/standalone/channels/telegram/sender.ts';
import { localeOf } from '../../server/src/features/workflows/standalone/channels/telegram/texts.ts';
import { runnerConfig } from '../../server/src/features/workflows/standalone/config.ts';
import { runnerFiles } from '../../server/src/features/workflows/standalone/files.ts';
import { tempDir } from '../support/fixture.ts';

describe('the Telegram transport of the runner', () => {
  it('splits a reply by paragraph under the part size and stops at the most parts', () => {
    const long = Array.from({ length: 5 }, (_, i) => `${i}`.repeat(30)).join('\n\n');
    const split = parts(long, 70, 10);
    expect(split.every((p) => p.length <= 70)).toBe(true);
    expect(split.join('\n\n')).toBe(long);
    expect(parts('x'.repeat(250), 100, 10)).toEqual(['x'.repeat(100), 'x'.repeat(100), 'x'.repeat(50)]);
    const capped = parts('a'.repeat(500), 100, 2);
    expect(capped).toHaveLength(2);
    expect(capped[1]!.endsWith('…')).toBe(true);
    expect(capped[1]!.length).toBeLessThanOrEqual(100);
  });

  it('answers in the language the visitor writes', () => {
    expect(localeOf(['en', 'ar'], 'كم يستغرق الشحن؟')).toBe('ar');
    expect(localeOf(['en', 'ar'], 'How long?', 'ar')).toBe('en');
    expect(localeOf(['en', 'ar'], '123', 'ar')).toBe('ar');
    expect(localeOf(['ar'], 'hello')).toBe('ar');
  });

  it('AC-28: pins the first bot id and refuses another unless a change is allowed', () => {
    const state = tempDir('pin');
    expect(pinBot(state, 11, false)).toBe(true);
    expect(pinBot(state, 11, false)).toBe(true);
    expect(pinBot(state, 12, false)).toBe(false);
    expect(pinBot(state, 12, true)).toBe(true);
    expect(pinBot(state, 11, false)).toBe(false);
  });

  it('reads its settings from RUNNER_* with typed defaults, and the token from a file too', () => {
    const c = runnerConfig({}).telegram;
    expect(c).toMatchObject({ token: null, partChars: 3_500, maxParts: 4, chatGapMs: 1_000, newChatsPerHour: 200, staffIds: [], handoffContextTurns: 10, handoffShowName: false });
    const file = `${tempDir('token')}/token`;
    fs.writeFileSync(file, 'from-a-file\n');
    expect(runnerConfig({ RUNNER_TELEGRAM_BOT_TOKEN_FILE: file }).telegram.token).toBe('from-a-file');
    expect(runnerConfig({ RUNNER_TELEGRAM_STAFF_IDS: '5, 6' }).telegram.staffIds).toEqual([5, 6]);
    expect(() => runnerConfig({ RUNNER_TELEGRAM_PART_CHARS: '5000' })).toThrow(/4096/);
    expect(() => runnerConfig({ RUNNER_TELEGRAM_STAFF_IDS: 'abc' })).toThrow(/user ids/);
  });

  it('the lines of an export keep their defaults, take the edits, and refuse an unknown key', () => {
    const c = telegramChannel({ ar: { greeting: 'أهلاً' } }, false).telegram!;
    expect(c.lines.ar.greeting).toBe('أهلاً');
    expect(c.lines.en.greeting).toBeTruthy();
    expect(c.handoff).toBeUndefined();
    expect(telegramChannel({}, true).telegram!.handoff!.en.staffPrefix).toBeTruthy();
    expect(() => parseTelegramLines({ en: { password: 'x' } })).toThrow();
    expect(() => parseTelegramLines({ fr: { greeting: 'x' } })).toThrow();
  });

  it('AC-31: the transport travels in the bundle with relative and node: imports only, and calls Telegram only through egressFetch', () => {
    const files = runnerFiles();
    for (const name of ['transport.ts', 'visitor.ts', 'sender.ts', 'chats.ts', 'texts.ts', 'pin.ts']) expect(files.map((f) => f.to)).toContain(`standalone/channels/telegram/${name}`);
    for (const f of files.filter((x) => x.to.endsWith('.ts'))) {
      for (const m of f.text.matchAll(/^(?:import|export)[^;'"]*?from\s+'([^']+)'/gm)) expect(m[1]!.startsWith('.') || m[1]!.startsWith('node:'), `${f.to}: ${m[1]}`).toBe(true);
    }
    const transport = files.find((f) => f.to === 'standalone/channels/telegram/transport.ts')!.text;
    expect(transport).not.toMatch(/\bfetch\(/);
    const main = files.find((f) => f.to === 'standalone/main.ts')!.text;
    expect(main).toMatch(/new TelegramTransport\(\{[^)]*fetchFn: egressFetch\(hosts\)/);
    expect(files.some((f) => /getFile/.test(f.text))).toBe(false);
  });
});
