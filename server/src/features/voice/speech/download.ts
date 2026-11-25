import { createHash } from 'node:crypto';
import fs from 'node:fs';

export interface FetchPlan {
  url: string;
  sha256: string;
  dest: string;
  fetch: typeof fetch;
  idleMs: number;
  retries: number;
  onBytes: (received: number) => void;
}

export const sha256File = (file: string): Promise<string> => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  fs.createReadStream(file).on('data', (d) => hash.update(d)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
});

async function pull(plan: FetchPlan, part: string): Promise<void> {
  const have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  const abort = new AbortController();
  let idle = setTimeout(() => abort.abort(), plan.idleMs);
  try {
    const res = await plan.fetch(plan.url, { signal: abort.signal, headers: have ? { range: `bytes=${have}-` } : {} });
    if (!res.ok || !res.body) throw new Error(`${new URL(plan.url).host} answered ${res.status}.`);
    const resumed = res.status === 206;
    const fd = fs.openSync(part, resumed ? 'a' : 'w');
    let received = resumed ? have : 0;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(idle);
        idle = setTimeout(() => abort.abort(), plan.idleMs);
        fs.writeSync(fd, chunk);
        received += chunk.length;
        plan.onBytes(received);
      }
    } finally { fs.closeSync(fd); }
  } finally { clearTimeout(idle); }
}

// Kept as dest.part until its SHA-256 matches, so an unverified file never has the final name; a broken transfer resumes.
export async function fetchVerified(plan: FetchPlan): Promise<void> {
  const part = `${plan.dest}.part`;
  let last: Error | null = null;
  for (let attempt = 0; attempt <= plan.retries; attempt++) {
    try {
      await pull(plan, part);
      if (await sha256File(part) !== plan.sha256) {
        fs.rmSync(part, { force: true });
        throw new Error('The download does not match the checksum ERZA pins; it was thrown away.');
      }
      fs.renameSync(part, plan.dest);
      return;
    } catch (e) {
      last = e as Error;
      if (last.message.includes('checksum')) throw last;
    }
  }
  throw new Error(`The download kept breaking: ${last?.message ?? 'unknown error'}`);
}
