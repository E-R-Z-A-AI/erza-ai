import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { DiskFileStore, FileRefused } from '../../server/src/features/files/index.ts';
import { declaredKind, isLie, sniff } from '../../server/src/features/files/sniff.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';
import { zip } from '../support/knowledge.ts';

const none = () => [];
const bytes = (...b: number[]) => new Uint8Array(b);

const dbs: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(dbs.splice(0).map((d) => d.close())); });

describe('file type by content', () => {
  it('knows the allowed kinds by their magic bytes', () => {
    expect(sniff(Buffer.from('%PDF-1.4'), 'x', none)?.kind).toBe('pdf');
    expect(sniff(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'x', none)?.type).toBe('png');
    expect(sniff(bytes(0xff, 0xd8, 0xff, 0xe0), 'x', none)?.type).toBe('jpg');
    expect(sniff(Buffer.from('GIF89a'), 'x', none)?.type).toBe('gif');
    expect(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 '), 'x', none)?.type).toBe('webp');
    expect(sniff(Buffer.from('RIFF\0\0\0\0WAVEfmt '), 'x', none)?.type).toBe('wav');
    expect(sniff(Buffer.from('ID3\x04'), 'x', none)?.type).toBe('mp3');
    expect(sniff(Buffer.from('fLaC'), 'x', none)?.type).toBe('flac');
    expect(sniff(Buffer.from('OggS'), 'x', none)?.type).toBe('ogg');
    expect(sniff(Buffer.from('\0\0\0\x20ftypM4A '), 'x', none)?.type).toBe('m4a');
    expect(sniff(Buffer.from('\0\0\0\x20ftypisom'), 'x', none)).toBeNull();
    expect(sniff(Buffer.from('# Title'), 'notes.md', none)).toMatchObject({ kind: 'md' });
    expect(sniff(Buffer.from('a,b\n1,2'), 'rows.CSV', none)).toMatchObject({ kind: 'csv' });
    expect(sniff(Buffer.from('<p>hi</p>'), 'page.html', none)).toMatchObject({ kind: 'html' });
    expect(sniff(Buffer.from('مرحبا'), 'ar.txt', none)).toMatchObject({ kind: 'txt' });
    expect(sniff(Buffer.from([0xe2, 0x82]), 'cut.txt', none)).toMatchObject({ kind: 'txt' });
    expect(sniff(Buffer.from([0xc3, 0x28]), 'bad.txt', none)).toBeNull();
    expect(sniff(Buffer.from('MZ\x90\0\x03\0'), 'tool.exe', none)).toBeNull();
  });

  it('a zip counts only as the office file its parts name', () => {
    const pk = Buffer.from('PK\x03\x04');
    expect(sniff(pk, 'a.docx', () => ['[Content_Types].xml', 'word/document.xml'])?.kind).toBe('docx');
    expect(sniff(pk, 'a.xlsx', () => ['xl/workbook.xml'])?.kind).toBe('xlsx');
    expect(sniff(pk, 'a.pptx', () => ['ppt/presentation.xml'])?.kind).toBe('pptx');
    expect(sniff(pk, 'a.docx', () => ['word/other.xml'])).toBeNull();
    expect(sniff(pk, 'a.zip', () => { throw new Error('damaged'); })).toBeNull();
  });

  it('a declared type that names another kind is a lie; text kinds may stand in for each other', () => {
    expect(isLie(declaredKind('application/pdf'), 'txt')).toBe(true);
    expect(isLie(declaredKind('text/plain'), 'md')).toBe(false);
    expect(isLie(declaredKind('application/octet-stream'), 'pdf')).toBe(false);
    expect(isLie(declaredKind('image/png; x=1'), 'image')).toBe(false);
    expect(isLie(declaredKind('text/html'), 'pdf')).toBe(true);
  });

  it('the store refuses a .pdf holding HTML, an .exe, a plain zip and a docx without its document (AC-3)', async () => {
    const databases = new DatabaseProviders({ dataDir: tempDir('sniff-db'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    dbs.push(databases);
    const store = new DiskFileStore({ databases, dir: tempDir('sniff'), limits: { maxBytes: 100_000, maxTotalBytes: 1_000_000, maxPerRun: 10, retentionHours: 1, sweepMinutes: 10, types: ['pdf', 'docx', 'txt', 'html', 'json'] } });
    const put = (name: string, mime: string, data: Buffer | string) => store.put(PERSONAL_SCOPE, name, mime, new Response(typeof data === 'string' ? data : new Uint8Array(data)).body!);
    const code = (p: Promise<unknown>) => p.then(() => 'stored', (e: FileRefused) => e.code);
    expect(await code(put('invoice.pdf', 'application/pdf', '<html><script>x</script></html>'))).toBe('mime-lie');
    expect(await code(put('tool.exe', 'application/octet-stream', Buffer.from('MZ\x90\0\x03\0\0\0'))) ).toBe('type-not-allowed');
    expect(await code(put('stuff.zip', 'application/zip', zip([{ name: 'a.txt', data: 'hi' }])))).toBe('type-not-allowed');
    expect(await code(put('letter.docx', '', zip([{ name: 'word/styles.xml', data: '<x/>' }])))).toBe('type-not-allowed');
    expect(await code(put('letter.docx', '', zip([{ name: 'word/document.xml', data: '<w:document/>' }])))).toBe('stored');
    expect(await code(put('data.json', 'application/json', '{nope'))).toBe('type-not-allowed');
    expect(await code(put('photo.png', 'image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))).toBe('type-not-allowed');
  });
});
