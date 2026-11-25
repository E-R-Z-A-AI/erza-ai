import fs from 'node:fs';
import path from 'node:path';
import { SESSION_TOKEN_ENV } from '../server/src/shared/session-tokens.ts';

// A session's own token comes in the environment; the file is the person's, for tools run outside a session.
export function bridgeToken(dataDir: string): string {
  return process.env[SESSION_TOKEN_ENV] || fs.readFileSync(path.join(dataDir, 'token'), 'utf8').trim();
}
