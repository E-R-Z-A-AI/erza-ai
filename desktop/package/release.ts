import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FeedEntry } from '../../contracts/desktop.ts';

export async function sha512Base64(file: string): Promise<string> {
  const hash = createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('base64');
}

// <channel>.json beside the installer: what the update check reads. Upload both to the feed folder.
export async function writeFeedEntry(installer: string, version: string, channel: string): Promise<string> {
  const entry: FeedEntry = { version, file: path.basename(installer), sha512: await sha512Base64(installer), size: fs.statSync(installer).size, releaseDate: new Date().toISOString() };
  const out = path.join(path.dirname(installer), `${channel}.json`);
  fs.writeFileSync(out, `${JSON.stringify(entry, null, 2)}\n`);
  return out;
}
