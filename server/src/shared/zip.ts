import { inflateRawSync } from 'node:zlib';

export class ZipError extends Error {}

interface Entry { name: string; method: number; flags: number; compressed: number; size: number; offset: number }

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
// The end record is 22 bytes plus a comment of at most 65,535.
const EOCD_SEARCH = 22 + 0xffff;

// Reads the members of a zip held in memory. Every member read counts against one budget of inflated bytes,
// so a small archive that expands enormously stops at the budget instead of filling memory.
export class ZipReader {
  private readonly buf: Buffer;
  private readonly entries = new Map<string, Entry>();
  private budget: number;

  constructor(buf: Buffer, maxInflatedBytes: number, maxEntries = Infinity) {
    this.buf = buf;
    this.budget = maxInflatedBytes;
    const end = this.findEnd();
    const count = buf.readUInt16LE(end + 10);
    let at = buf.readUInt32LE(end + 16);
    if (count === 0xffff || at === 0xffffffff) throw new ZipError('ZIP64 archives are not supported');
    if (count > maxEntries) throw new ZipError(`the archive holds more than ${maxEntries} members`);
    for (let i = 0; i < count; i++) {
      if (at + 46 > buf.length || buf.readUInt32LE(at) !== CENTRAL) throw new ZipError('damaged central directory');
      const nameLength = buf.readUInt16LE(at + 28);
      const entry: Entry = {
        flags: buf.readUInt16LE(at + 8), method: buf.readUInt16LE(at + 10),
        compressed: buf.readUInt32LE(at + 20), size: buf.readUInt32LE(at + 24), offset: buf.readUInt32LE(at + 42),
        name: buf.toString('utf8', at + 46, at + 46 + nameLength),
      };
      this.entries.set(entry.name, entry);
      at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    }
  }

  names(): string[] { return [...this.entries.keys()]; }

  has(name: string): boolean { return this.entries.has(name); }

  text(name: string): string | null {
    const e = this.entries.get(name);
    if (!e) return null;
    if (e.flags & 1) throw new ZipError('the file is encrypted');
    if (e.method !== 0 && e.method !== 8) throw new ZipError(`unsupported compression method ${e.method}`);
    if (e.size > this.budget) throw new ZipError('the content expands beyond the size limit');
    if (e.offset + 30 > this.buf.length || this.buf.readUInt32LE(e.offset) !== LOCAL) throw new ZipError('damaged entry');
    const start = e.offset + 30 + this.buf.readUInt16LE(e.offset + 26) + this.buf.readUInt16LE(e.offset + 28);
    if (start + e.compressed > this.buf.length) throw new ZipError('truncated entry');
    const data = this.buf.subarray(start, start + e.compressed);
    let out: Buffer;
    if (e.method === 0) out = data;
    else {
      // The declared size can lie; maxOutputLength is what actually stops a bomb.
      try { out = inflateRawSync(data, { maxOutputLength: Math.max(1, this.budget) }); } catch (error) {
        throw new ZipError((error as Error).name === 'RangeError' ? 'the content expands beyond the size limit' : 'damaged compressed data');
      }
    }
    this.budget -= out.length;
    if (this.budget < 0) throw new ZipError('the content expands beyond the size limit');
    return out.toString('utf8');
  }

  private findEnd(): number {
    const stop = Math.max(0, this.buf.length - EOCD_SEARCH);
    for (let i = this.buf.length - 22; i >= stop; i--) if (this.buf.readUInt32LE(i) === EOCD) return i;
    throw new ZipError('not a zip archive');
  }
}
