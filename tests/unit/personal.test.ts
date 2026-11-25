import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPreviewable, isSensitive, sessionFor } from '../../server/src/features/artifacts/index.ts';
import { displayTarget, fromRegistry } from '../../server/src/features/mcp/index.ts';
import { folderName } from '../../server/src/features/projects/index.ts';
import { codexMcpConfig } from '../../server/src/features/sessions/providers/codex.ts';
import { parseSkillHead } from '../../server/src/features/skills/index.ts';
import { hookBlocked } from '../../web/src/features/sessions/timeline.ts';
import { plural } from '../../web/src/shared/format.ts';

describe('SKILL.md frontmatter', () => {
  it('reads scalars, quoted values, folded and literal blocks, lists and the metadata map', () => {
    const head = parseSkillHead(['---', 'name: pdf-tools', 'description: "Fill: forms, merge files"', 'license: Apache-2.0', 'allowed-tools: Bash(python:*) Read', 'summary: >-', '  one', '  two', 'steps: |', '  a', '  b', 'tags:', '  - x', '  - "y"', 'metadata:', '  category: documents', '  version: "1.2"', '---', '', '# Body', 'text'].join('\n'));
    expect(head.fields).toMatchObject({ name: 'pdf-tools', description: 'Fill: forms, merge files', license: 'Apache-2.0', 'allowed-tools': 'Bash(python:*) Read', summary: 'one two', steps: 'a\nb', tags: 'x, y' });
    expect(head.metadata).toEqual({ category: 'documents', version: '1.2' });
    expect(head.body).toBe('# Body\ntext');
  });
  it('reads a head that was cut before its closing fence, CRLF files, and files with no frontmatter', () => {
    expect(parseSkillHead('---\nname: cut\ndescription: still read').fields).toEqual({ name: 'cut', description: 'still read' });
    expect(parseSkillHead('﻿---\r\nname: win\r\ndescription: crlf\r\n---\r\nbody\r\n')).toMatchObject({ fields: { name: 'win', description: 'crlf' }, body: 'body\r\n' });
    expect(parseSkillHead('# Just markdown')).toEqual({ fields: {}, metadata: {}, body: '# Just markdown' });
  });
});

describe('what the page is shown of an MCP connection', () => {
  it('redacts anything that reads as a credential in arguments and addresses', () => {
    expect(displayTarget({ name: 'a', transport: 'stdio', command: '/usr/bin/npx', args: ['-y', 'pkg', '--api-key', 'sk-123', '--token=abc', 'https://user:pw@host/x?key=1'], env: {} })).toBe('npx -y pkg --api-key ••• --token=••• https://•••@host/x?•••');
    expect(displayTarget({ name: 'a', transport: 'http', url: 'https://mcp.example.com/mcp?apiKey=secret#frag', headers: {} })).toBe('https://mcp.example.com/mcp');
    expect(displayTarget({ name: 'p', transport: 'stdio', command: 'npx', args: ['-y', 'server-postgres', 'postgresql://admin:S3cret@db.local:5432/app'], env: {} })).toBe('npx -y server-postgres postgresql://•••@db.local:5432/app');
    expect(displayTarget({ name: 'm', transport: 'stdio', command: 'npx', args: ['mongodb+srv://u:p@cluster/x'], env: {} })).toBe('npx mongodb+srv://•••@cluster/x');
  });
  it('reads a registry entry loosely and ignores what it does not know', () => {
    const entry = fromRegistry({ server: { name: 'io.example/docs', description: 'Docs', version: '1.0.0', future: { x: 1 }, repository: { url: 'https://github.com/example/docs' }, remotes: [{ type: 'streamable-http', url: 'https://docs.example/mcp', headers: [{ name: 'Authorization', isSecret: true }] }], packages: [{ registryType: 'npm', identifier: '@example/docs', transport: { type: 'stdio' }, environmentVariables: [{ name: 'DOCS_KEY' }] }] }, _meta: {} });
    expect(entry).toEqual({ id: 'registry:io.example/docs', name: 'io.example/docs', title: 'docs', description: 'Docs', version: '1.0.0', source: 'registry', transports: ['http', 'stdio'], remoteUrl: 'https://docs.example/mcp', packages: ['npm: @example/docs'], requires: ['Authorization', 'DOCS_KEY'], homepage: 'https://github.com/example/docs' });
    expect(fromRegistry({ server: { description: 'no name' } })).toBeNull();
    expect(fromRegistry({ server: { name: 'x', remotes: [{ type: 'sse', url: 'javascript:alert(1)' }] } })?.remoteUrl).toBeNull();
  });
});

describe('MCP servers handed to Codex', () => {
  it('passes secret values through the environment by name, not on the command line', () => {
    const { config, env, clashes } = codexMcpConfig([
      { name: 'my.tool', transport: 'stdio', command: 'tool', args: ['serve'], env: { TOOL_KEY: 's3cret', PATH: '/custom' } },
      { name: 'remote', transport: 'http', url: 'https://x/mcp', headers: { Authorization: 'Bearer abc' } },
      { name: 'other', transport: 'stdio', command: 'other', args: [], env: { TOOL_KEY: 'different-s3cret' } },
    ], { PATH: '/usr/bin' });
    expect(config.my_tool).toEqual({ command: 'tool', args: ['serve'], env_vars: ['TOOL_KEY'] });
    expect(config.remote).toEqual({ url: 'https://x/mcp', env_http_headers: { Authorization: 'ACC_MCP_1_0' } });
    expect(config.other).toEqual({ command: 'other', args: [], env_vars: [] });
    expect(env).toEqual({ TOOL_KEY: 's3cret', ACC_MCP_1_0: 'Bearer abc' });
    // A name taken with another value, in the bridge or by an earlier server, is refused rather than inlined.
    expect(clashes).toEqual(['my.tool (PATH)', 'other (TOOL_KEY)']);
    expect(JSON.stringify(config)).not.toMatch(/s3cret|Bearer abc|\/custom/);
  });
});

describe('small rules', () => {
  it('names a project folder safely in any script', () => {
    expect(folderName('Market research: Q3/Q4')).toBe('Market-research-Q3-Q4');
    expect(folderName('بحث السوق')).toBe('بحث-السوق');
    expect(folderName('../../etc')).toBe('etc');
    expect(folderName('***')).toBe('project');
    expect(folderName('x'.repeat(200))).toHaveLength(60);
  });
  it('never lists or opens credential files, wherever they sit', () => {
    for (const p of ['.env', '.env.local', 'config/.env.production', 'deploy/server.pem', 'id_rsa', 'a/id_ed25519.pub', 'secrets.json', 'credentials', 'x/secret.yaml']) expect(isSensitive(p), p).toBe(true);
    for (const p of ['environment.md', 'src/keyboard.ts', 'docs/secrets-policy.md', 'notes.txt']) expect(isSensitive(p), p).toBe(false);
    expect(isPreviewable('notes/plan.md')).toBe(true);
    expect(isPreviewable('photo.png')).toBe(false);
    expect(isPreviewable('.env.md')).toBe(false);
  });
  it('ties a file to the latest session that was running when it was written', () => {
    const sessions = [{ id: 'a', title: 'first', from: '2026-01-01T10:00:00Z', to: '2026-01-01T11:00:00Z' }, { id: 'b', title: 'second', from: '2026-01-01T10:30:00Z', to: '2026-01-01T12:00:00Z' }];
    expect(sessionFor('2026-01-01T10:45:00Z', sessions)).toEqual({ id: 'b', title: 'second' });
    expect(sessionFor('2026-01-01T10:15:00Z', sessions)).toEqual({ id: 'a', title: 'first' });
    expect(sessionFor('2026-01-01T13:00:00Z', sessions)).toBeNull();
  });
  it('recognises a hook that refused, by exit code or by a structured answer', () => {
    expect(hookBlocked({ exitCode: 2, output: 'BLOCKED: outside this task' })).toBe(true);
    expect(hookBlocked({ exitCode: 0, output: '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"outside this task"}}' })).toBe(true);
    expect(hookBlocked({ exitCode: 0, output: '{ "decision": "block", "reason": "BLOCKED BY .agents/MAINTENANCE.md" }' })).toBe(true);
    expect(hookBlocked({ exitCode: 0, output: 'SESSION BRIEF' })).toBe(false);
    expect(hookBlocked({ exitCode: 1, output: '' })).toBe(false);
  });
});

const ROOT = path.resolve(import.meta.dirname, '../..');
function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
}
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join('/');

// Not a claim of multi-user security: only that single ownership is decided in one place, so it can be replaced.
describe('workspace ownership is decided in one place', () => {
  const all = [...sources(path.join(ROOT, 'server/src')), ...sources(path.join(ROOT, 'web/src'))];
  // A workspace is named by its kind and name; the personal space above the projects is another thing.
  it('no code outside the workspace feature creates a workspace or names the personal one', () => {
    const naming = all.filter((f) => !rel(f).startsWith('server/src/features/workspace/') && /(kind|name):\s*['"`][Pp]ersonal['"`]|\bws_/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(naming).toEqual([]);
  });
  it('only the project registry and the workspace-wide screens ask which workspace a request belongs to', () => {
    const asking = all.filter((f) => /workspaces\.current\(\)/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort();
    expect(asking).toEqual(['server/src/features/home/routes.ts', 'server/src/features/projects/registry.ts', 'server/src/features/workspace/routes.ts']);
  });
  it('skills, MCP, artifacts and sessions reach projects only through the registry, never the registry file', () => {
    const reading = all.filter((f) => /\/features\//.test(rel(f)) && !rel(f).startsWith('server/src/features/projects/') && /(?<![-\w])projects\.json/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(reading).toEqual([]);
  });
});
