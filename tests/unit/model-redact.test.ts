import { describe, expect, it } from 'vitest';
import { redactBody } from '../../server/src/features/models/gateway.ts';

describe('what a cloud model call carries', () => {
  it('hides keys and passwords in every string of the body and leaves the rest as it was', () => {
    const body = { model: 'm', temperature: 0.2, messages: [{ role: 'user', content: 'deploy with password=hunter22 and key sk-abcdefghijklmnopqrstuvwxyz123' }] };
    const out = redactBody(body) as typeof body;
    expect(out.model).toBe('m');
    expect(out.temperature).toBe(0.2);
    expect(out.messages[0].content).not.toContain('hunter22');
    expect(out.messages[0].content).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123');
  });

  it('leaves image data alone, where a key pattern could match by chance', () => {
    const image = `data:image/png;base64,${'AKIA0123456789ABCDEF+'.repeat(40)}`;
    expect(redactBody({ image })).toEqual({ image });
  });
});

describe('long strings that look like base64', () => {
  it('hides a base64 string that decodes to text holding a key, and keeps media', () => {
    const encoded = Buffer.from(`${'x'.repeat(300)} token=sk-abcdefghijklmnopqrstuvwxyz123`).toString('base64');
    expect(redactBody({ file: encoded })).toEqual({ file: '••• hidden •••' });
    expect(redactBody({ file: `data:text/plain;base64,${encoded}` })).toEqual({ file: '••• hidden •••' });
  });

  it('redacts long plain text that only has base64 letters and spaces', () => {
    const text = `${'word '.repeat(60)}password=hunter22secret`;
    expect((redactBody({ text }) as { text: string }).text).not.toContain('hunter22secret');
  });
});
