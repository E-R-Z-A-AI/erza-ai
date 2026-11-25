import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeAtomic } from './atomic-write.ts';

export { writeAtomic };

// The application's own state, outside every repository: registered folders, session history, the bridge token.
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export class Store {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
    fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true });
  }

  readJson<T>(name: string, fallback: T): T {
    const file = path.join(this.dir, name);
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  }

  writeJson(name: string, value: unknown): void {
    const file = path.join(this.dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, JSON.stringify(value, null, 2));
  }

  removeJson(name: string): void { fs.rmSync(path.join(this.dir, name), { force: true }); }

  // An unreadable file is moved aside, never overwritten: the next write must not destroy what a person could still recover.
  quarantine(name: string): string {
    const file = path.join(this.dir, name);
    const aside = `${file}.unreadable-${Date.now()}`;
    fs.renameSync(file, aside);
    return aside;
  }

  // For a store that can start empty: an unreadable or wrongly shaped file is moved aside with a message, and the fallback is used.
  readJsonOrAside<T>(name: string, fallback: T, valid: (value: unknown) => boolean = () => true): T {
    try {
      const value = this.readJson<unknown>(name, fallback);
      if (valid(value)) return value as T;
    } catch { /* moved aside below */ }
    try { console.warn(`${name} could not be read; it was kept as ${this.quarantine(name)} and starts empty.`); } catch { /* the original stays where it is */ }
    return fallback;
  }

  listJson(subdir: string): string[] {
    const dir = path.join(this.dir, subdir);
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => `${subdir}/${f}`) : [];
  }

  // A fresh token per start: a page that read an old one cannot reuse it.
  issueToken(): string {
    const token = randomBytes(32).toString('base64url');
    const file = path.join(this.dir, 'token');
    fs.writeFileSync(file, token, { encoding: 'utf8', mode: 0o600 });
    return token;
  }
}
