import zlib from 'node:zlib';
import { HttpError } from '../../shared/http.ts';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const DOS_DATE = 0x21;

export function writeZip(files: Map<string, string | Buffer>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, body] of files) {
    const data = Buffer.from(body);
    const label = Buffer.from(name);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(label.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(CENTRAL, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8); entry.writeUInt16LE(DOS_DATE, 14);
    entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(label.length, 28); entry.writeUInt32LE(offset, 42);
    central.push(entry, label);
    parts.push(local, label, data);
    offset += 30 + label.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

export interface ZipLimits { files: number; unpackedBytes: number; fileBytes: number }
export interface ZipFiles { names: string[]; read(name: string): Buffer | null }

const refuse = (message: string) => new HttpError(message, 422, 'zip-refused');

function safeName(name: string): void {
  const bad = !name || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').some((s) => s === '..' || s === '.');
  if (bad) throw refuse(`The zip holds a path that leaves its folder: "${name.slice(0, 80)}".`);
}

// Reads a zip held in memory. Every name is checked before any file is read, and nothing is ever written to disk from it.
export function readZip(buf: Buffer, limits: ZipLimits): ZipFiles {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) if (buf.readUInt32LE(i) === END) { end = i; break; }
  if (end < 0) throw refuse('This is not a zip file.');
  const total = buf.readUInt16LE(end + 10);
  const size = buf.readUInt32LE(end + 12);
  const start = buf.readUInt32LE(end + 16);
  if (buf.readUInt16LE(end + 4) !== 0 || total === 0xffff || size === 0xffffffff || start === 0xffffffff) throw refuse('Multi-part and zip64 files are not accepted.');
  if (total > limits.files) throw refuse(`The zip holds ${total} entries; at most ${limits.files}.`);
  if (start + size > end) throw refuse('The zip directory is damaged.');

  const entries = new Map<string, { method: number; csize: number; usize: number; crc: number; at: number }>();
  let unpacked = 0;
  let pos = start;
  for (let n = 0; n < total; n++) {
    if (pos + 46 > end || buf.readUInt32LE(pos) !== CENTRAL) throw refuse('The zip directory is damaged.');
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const [crc, csize, usize] = [buf.readUInt32LE(pos + 16), buf.readUInt32LE(pos + 20), buf.readUInt32LE(pos + 24)];
    const [nameLen, extraLen, commentLen] = [buf.readUInt16LE(pos + 28), buf.readUInt16LE(pos + 30), buf.readUInt16LE(pos + 32)];
    const mode = buf.readUInt32LE(pos + 38) >>> 16;
    const host = buf.readUInt16LE(pos + 4) >> 8;
    const at = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw refuse('An encrypted zip is not accepted.');
    if (host === 3 && (mode & 0xf000) === 0xa000) throw refuse(`The zip holds a symbolic link, "${name.slice(0, 80)}".`);
    if (name.endsWith('/')) continue;
    safeName(name);
    if (entries.has(name)) throw refuse(`The zip names "${name.slice(0, 80)}" twice.`);
    if (method !== 0 && method !== 8) throw refuse('The zip uses a compression this ERZA does not read.');
    if (usize > limits.fileBytes) throw refuse(`"${name.slice(0, 80)}" is larger than ${limits.fileBytes} bytes.`);
    unpacked += usize;
    if (unpacked > limits.unpackedBytes) throw refuse(`The zip unpacks to more than ${limits.unpackedBytes} bytes.`);
    entries.set(name, { method, csize, usize, crc, at });
  }

  return {
    names: [...entries.keys()],
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      if (e.at + 30 > buf.length || buf.readUInt32LE(e.at) !== LOCAL) throw refuse('The zip is damaged.');
      const from = e.at + 30 + buf.readUInt16LE(e.at + 26) + buf.readUInt16LE(e.at + 28);
      if (from + e.csize > start) throw refuse('The zip is damaged.');
      const raw = buf.subarray(from, from + e.csize);
      let data: Buffer;
      try { data = e.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: e.usize }); } catch { throw refuse(`"${name.slice(0, 80)}" does not unpack to its stated size.`); }
      if (data.length !== e.usize || zlib.crc32(data) !== e.crc) throw refuse(`"${name.slice(0, 80)}" does not match its checksum.`);
      return data;
    },
  };
}
