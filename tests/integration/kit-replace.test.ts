import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { git, plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';

type Op = { id: string; op: string; status: string; message: string };
const created: string[] = [];
const track = (dir: string) => { created.push(dir); return dir; };
afterAll(() => { for (const dir of created) removeTree(dir); });

// A stand-in for the kit: its install.ps1 logs every argument list it gets, and -Replace leaves a current layout.
function fakeKit(): string {
  const dir = track(tempDir('fakekit'));
  fs.mkdirSync(path.join(dir, 'kit'));
  fs.writeFileSync(path.join(dir, 'install.ps1'), `
param([string] $Target, [switch] $Update, [switch] $Replace, [switch] $Plan, [switch] $Force, [string] $ArchiveDir)
Add-Content -LiteralPath (Join-Path $PSScriptRoot 'calls.log') -Value (($PSBoundParameters.Keys | Where-Object { $_ -ne 'Target' } | Sort-Object) -join ' ')
if ($Plan) { '{"found":["AGENTS.md",".cursorrules"],"archive":".harness-archive/20261111T000000Z","dirty":[],"refusal":null}'; exit 0 }
New-Item -ItemType Directory (Join-Path $Target '.harness-archive/20261111T000000Z') -Force | Out-Null
Move-Item (Join-Path $Target 'AGENTS.md') (Join-Path $Target '.harness-archive/20261111T000000Z/AGENTS.md')
New-Item -ItemType Directory (Join-Path $Target '.claude/scripts/workflow'), (Join-Path $Target '.agents/harness') -Force | Out-Null
Set-Content (Join-Path $Target '.claude/scripts/workflow/workflow.ps1') 'exit 0'
Set-Content (Join-Path $Target '.agents/harness/scopes.json') '{}'
'archive .harness-archive/20261111T000000Z/'
`);
  return dir;
}

async function register(app: TestApp, folder: string): Promise<string> {
  const r = await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: folder } });
  expect(r.status).toBe(201);
  return r.body.project.id;
}

describe('replacing an earlier agent setup with the kit', () => {
  it('lists what the installer would archive, then runs -Replace only after confirmation, audited', async () => {
    const kit = fakeKit();
    const app = makeApp({ ACC_KIT_DIR: kit });
    const repo = track(plainRepo('replace'));
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# theirs\n');
    git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'another setup');
    const id = await register(app, repo);

    const plan = await app.json<{ found: string[]; archive: string; refusal: string | null }>(`/api/projects/${id}/kit/replace-plan`);
    expect(plan.status).toBe(200);
    expect(plan.body).toEqual({ found: ['AGENTS.md', '.cursorrules'], archive: '.harness-archive/20261111T000000Z', dirty: [], refusal: null, mentions: [], mentionsTotal: 0 });
    expect(fs.existsSync(path.join(repo, 'AGENTS.md'))).toBe(true);

    expect((await app.json(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'replace-kit' } })).status).toBe(428);
    expect((await app.json(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'replace-kit -Force', confirm: true } })).status).toBe(400);
    const started = await app.json<{ operation: Op }>(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'replace-kit', confirm: true, args: ['-Force'], archiveDir: '..' } });
    expect(started.status).toBe(202);
    const done = await waitFor(async () => {
      const r = await app.json<{ operation: Op }>(`/api/operations/${started.body.operation.id}`);
      return r.body.operation.status !== 'running' && r.body.operation;
    });
    expect(done.status).toBe('passed');
    expect(done.message).toBe('replace-kit passed; the old agent setup is in .harness-archive/20261111T000000Z/');
    expect(fs.readFileSync(path.join(repo, '.harness-archive/20261111T000000Z/AGENTS.md'), 'utf8')).toBe('# theirs\n');

    // Request fields never reach the installer: only the allowlisted switches do.
    expect(fs.readFileSync(path.join(kit, 'calls.log'), 'utf8').trim().split(/\r?\n/)).toEqual(['Plan Replace', 'Replace']);

    const rows = app.services.audit.snapshot({ area: 'harness' }).rows;
    expect(rows.some((r) => r.action === 'operation started' && r.detail === 'replace-kit' && r.actor === 'person')).toBe(true);
    await waitFor(async () => app.services.audit.snapshot({ area: 'harness' }).rows.find((r) => r.action === 'operation finished' && r.detail.startsWith('replace-kit')));
    expect(app.services.audit.snapshot({ area: 'harness' }).rows.find((r) => r.action === 'operation finished' && r.detail.startsWith('replace-kit'))?.detail).toContain('.harness-archive/20261111T000000Z/');
  });

  it('says so when the kit is missing instead of planning anything', async () => {
    const app = makeApp({ ACC_KIT_DIR: track(tempDir('nokit')) });
    const id = await register(app, track(plainRepo('replace-nokit')));
    expect((await app.json(`/api/projects/${id}/kit/replace-plan`)).status).toBe(409);
    expect((await app.json(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'replace-kit', confirm: true } })).status).toBe(409);
  });
});
