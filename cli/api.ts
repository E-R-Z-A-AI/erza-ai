import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, type Config } from '../server/src/shared/config.ts';
import { TOKEN_HEADER } from '../server/src/shared/security.ts';

export const EXIT = { ok: 0, error: 1, notRunning: 2, sessionFailed: 3, sessionCancelled: 4 } as const;

export class CliError extends Error {
  readonly code: number;
  constructor(message: string, code: number = EXIT.error) { super(message); this.code = code; }
}

export class Api {
  readonly config: Config;
  readonly pollMs: number;
  // The port that answered; the installed app may have moved off ACC_PORT when another program held it.
  private port: number;
  constructor(config: Config = loadConfig()) { this.config = config; this.pollMs = config.cliPollMs; this.port = config.port; }

  // The port the desktop app remembers in the data folder, when it differs from ACC_PORT.
  private appPort(): number | null {
    try {
      const port = (JSON.parse(fs.readFileSync(path.join(this.config.dataDir, 'desktop', 'state.json'), 'utf8')) as { port?: unknown }).port;
      return Number.isInteger(port) && port !== this.port ? port as number : null;
    } catch { return null; }
  }

  private token(): string {
    try { return fs.readFileSync(path.join(this.config.dataDir, 'token'), 'utf8').trim(); } catch {
      throw new CliError(`ERZA is not running: no token in ${this.config.dataDir}. Start it with npm start.`, EXIT.notRunning);
    }
  }

  base(): string {
    // A bridge listening on every interface is reached on loopback.
    const host = this.config.host === '0.0.0.0' || this.config.host === '::' ? '127.0.0.1' : this.config.host.includes(':') ? `[${this.config.host}]` : this.config.host;
    return `http://${host}:${this.port}`;
  }

  async call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', route: string, body?: unknown): Promise<T> {
    const token = this.token();
    const send = () => fetch(this.base() + route, {
      method,
      headers: { [TOKEN_HEADER]: token, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    let res: Response;
    try { res = await send(); } catch {
      const tried = this.base();
      const other = this.appPort();
      if (other === null) throw new CliError(`ERZA is not running at ${tried}. Start it with npm start.`, EXIT.notRunning);
      this.port = other;
      try { res = await send(); } catch {
        this.port = this.config.port;
        throw new CliError(`ERZA is not running at ${tried}, nor on port ${other} where the app last ran. Start it with npm start, or open the ERZA app.`, EXIT.notRunning);
      }
    }
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) throw new CliError((data as { error?: string } | null)?.error ?? `The bridge answered ${res.status}.`);
    return data as T;
  }

  get<T>(route: string): Promise<T> { return this.call('GET', route); }
  post<T>(route: string, body: unknown = {}): Promise<T> { return this.call('POST', route, body); }
  put<T>(route: string, body: unknown): Promise<T> { return this.call('PUT', route, body); }
  delete<T>(route: string, body: unknown = {}): Promise<T> { return this.call('DELETE', route, body); }
}

export const enc = encodeURIComponent;
