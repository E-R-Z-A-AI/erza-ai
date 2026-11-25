import { describe, expect, it } from 'vitest';
import { ChildParseHost } from '../../server/src/features/files/extract/host.ts';
import { FileExtractor } from '../../server/src/features/files/extract/service.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const SCOPE = { kind: 'personal' as const, id: 'me' };
const TIMEOUT = 20_000;
const store = memoryFileStore();
const extractor = new FileExtractor({ store, host: new ChildParseHost({ timeoutMs: TIMEOUT, memoryMb: 256, outputChars: 2_000_000 }), limits: { chars: 50_000, maxPages: 1, minPageChars: 1, maxInflatedBytes: 1, maxZipEntries: 1, labelChars: 60 } });
const read = (html: string) => extractor.extract({ scope: SCOPE, file: store.add(SCOPE, 'page.html', html), format: 'markdown', signal: new AbortController().signal });

describe('reading HTML (AC-11)', () => {
  it('drops script, style, iframes, objects, comments and hidden text, and keeps only web and mail links', async () => {
    const page = `<html><head><title>T</title><style>p{}</style></head><body>
      <p>Visible <a href="javascript:alert(1)">click</a> and <a href="https://ok.example/a b">ok</a> <a href="mailto:a@b.c">mail</a> <a href="data:text/html,x">data</a></p>
      <script>steal()</script><noscript>ns</noscript><iframe src="https://evil.example"></iframe><object data="x.swf">obj</object>
      <!-- secret comment --><div hidden>hidden one</div><span aria-hidden="true">hidden two</span><p style="display:none">hidden three</p>
      <img src="https://tracker.example/p.gif"><p>&lt;b&gt; entity &amp; done</p></body></html>`;
    const r = await read(page);
    for (const gone of ['steal', 'ns', 'evil', 'obj', 'secret comment', 'hidden one', 'hidden two', 'hidden three', 'javascript', 'tracker', 'data:', 'p{}']) expect(r.text).not.toContain(gone);
    expect(r.text).toContain('Visible click and [ok](https://ok.example/a%20b) [mail](mailto:a@b.c) data');
    expect(r.text).toContain('<b> entity & done');
  }, 30_000);

  it('a 5 MB nested-tag body finishes within the time cap', async () => {
    const depth = 5_000_000 / 11;
    const started = Date.now();
    const r = await read(`${'<div><span>'.repeat(depth)}deep${'</span></div>'.repeat(10)}`);
    expect(r.text).toContain('deep');
    expect(Date.now() - started).toBeLessThan(TIMEOUT);
  }, 60_000);
});
