import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const MCP_FIXTURE = path.join(import.meta.dirname, 'mcp-server.mjs');

export function writeSkill(root: string, folder: string, fields: Record<string, string>, body = 'Do the thing.\n', files: Record<string, string> = {}): string {
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  const head = Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\n');
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\n${head}\n---\n\n${body}`);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return path.join(dir, 'SKILL.md');
}

// A Claude-Code-shaped configuration file naming the stdio fixture server, with a secret in its environment.
export function writeClaudeConfig(file: string, servers: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }));
}

export const stdioFixture = (marker: string) => ({ type: 'stdio', command: process.execPath, args: [MCP_FIXTURE], env: { FIXTURE_MARKER: marker } });

export async function httpFixture(bearer?: string): Promise<{ url: string; stop: () => void; child: ChildProcess }> {
  const child = spawn(process.execPath, [MCP_FIXTURE, '--http', '0'], { env: { ...process.env, ...(bearer ? { FIXTURE_BEARER: bearer } : {}) }, stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise<string>((resolve, reject) => {
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => { const m = /listening (\d+)/.exec(chunk); if (m) resolve(m[1]); });
    child.on('exit', () => reject(new Error('the MCP fixture exited before listening')));
  });
  return { url: `http://127.0.0.1:${port}/mcp`, stop: () => { child.kill(); }, child };
}
