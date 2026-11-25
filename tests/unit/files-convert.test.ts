import { describe, expect, it } from 'vitest';
import { FileConverter, markdownToText, type ConvertPair } from '../../server/src/features/files/convert.ts';
import { ChildParseHost } from '../../server/src/features/files/extract/host.ts';
import { FileExtractor } from '../../server/src/features/files/extract/service.ts';
import { xlsxFile } from '../support/file-fixtures.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const ME = { kind: 'personal' as const, id: 'me' };
const LIMITS = { chars: 200, maxPages: 1, minPageChars: 1, maxInflatedBytes: 100_000, maxZipEntries: 20, labelChars: 40 };
const host = new ChildParseHost({ timeoutMs: 30_000, memoryMb: 256, outputChars: 1_000_000 });
const store = memoryFileStore();
const converter = new FileConverter({ store, host, extractor: new FileExtractor({ store, host, limits: LIMITS }), limits: LIMITS });
const signal = new AbortController().signal;
const convert = (pair: ConvertPair, source: unknown, as: 'value' | 'file' = 'value') => converter.convert({ scope: ME, pair, source: source as never, as, signal });

describe('file.convert pairs (AC-19)', () => {
  it('converts the six pairs from files and values', async () => {
    expect((await convert('csv>json', store.add(ME, 'a.csv', 'a,b\n1,"x,y"'))).value).toEqual([{ a: '1', b: 'x,y' }]);
    expect((await convert('csv>json', 'a;b\n1;2')).value).toEqual([{ a: '1', b: '2' }]);
    expect((await convert('json>csv', [{ a: 1, b: 'q"t' }, { a: 2, c: '=HYPERLINK("x")' }])).value).toBe('a,b,c\r\n1,"q""t",\r\n2,,"\'=HYPERLINK(""x"")"');
    expect((await convert('json>md', [{ a: 'x|y', b: 2 }])).value).toBe('| a | b |\n| --- | --- |\n| x\\|y | 2 |');
    expect((await convert('html>md', '<h1>T</h1><script>x()</script><p>body</p>')).value).toBe('# T\n\nbody');
    expect((await convert('md>txt', '# Title\n**bold** [link](https://e.com)')).value).toBe('Title\nbold link (https://e.com)');
    expect((await convert('xlsx>csv', store.add(ME, 'a.xlsx', xlsxFile([{ name: 'S', rows: [['id', 'n'], ['1', 'a,b']] }])))).value).toBe('id,n\r\n1,"a,b"');
  }, 60_000);

  it('can keep the result as a new file in the store', async () => {
    const out = await convert('json>md', [{ a: 1 }], 'file');
    expect(out.file).toMatchObject({ name: 'converted.md', mime: 'text/markdown' });
    expect(out.untrusted).toBe(true);
  });

  it('caps text output and refuses a pair it does not know', async () => {
    const long = await convert('md>txt', 'x'.repeat(LIMITS.chars + 50));
    expect(long).toMatchObject({ truncated: true });
    expect((long.value as string).length).toBe(LIMITS.chars);
    await expect(convert('md>html' as ConvertPair, 'x')).rejects.toThrow('There is no conversion');
    await expect(convert('json>csv', 'not json')).rejects.toThrow('not JSON');
    await expect(convert('json>csv', [1, 2])).rejects.toThrow('list of objects');
  });

  it('strips markdown marks in linear time on hostile input', () => {
    const t0 = performance.now();
    markdownToText(`${'['.repeat(50_000)}${'*'.repeat(50_000)}`);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
