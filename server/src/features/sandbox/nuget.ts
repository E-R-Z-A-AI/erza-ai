import fs from 'node:fs';
import path from 'node:path';

const SECRETS = /packageSourceCredentials|<apikeys\b/i;
const checked = new Map<string, { stamp: string; secret: boolean }>();

const listed = (dir: string): string[] | null => {
  try { return fs.readdirSync(dir).map((f) => path.join(dir, f)); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null; }
};
const stampOf = (file: string): string => { try { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}`; } catch { return 'none'; } };
const holds = (file: string): boolean => {
  try { return SECRETS.test(fs.readFileSync(file, 'utf8')); } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT'; }
};

// Whether NuGet's user settings hold a feed password or a push key; read again only when a file changed. Unreadable counts as holding one.
export function nugetHoldsSecrets(dir: string): boolean {
  const extra = listed(path.join(dir, 'config'));
  if (!extra) return true;
  const files = [path.join(dir, 'NuGet.Config'), ...extra];
  const stamp = files.map((f) => `${f}=${stampOf(f)}`).join('|');
  const known = checked.get(dir);
  if (known?.stamp === stamp) return known.secret;
  const secret = files.some(holds);
  checked.set(dir, { stamp, secret });
  return secret;
}
