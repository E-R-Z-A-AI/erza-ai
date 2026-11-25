import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { KitProject } from '../../contracts/api.ts';
import { kitUpdateItems } from '../../server/src/features/inbox/health.ts';
import { distinctiveTerms, entryFiles, firstParagraph, readManifests, titleOf } from '../../server/src/features/knowledge/cards/read.ts';
import { canonicalFolder, projectId } from '../../server/src/features/projects/registry.ts';
import { cleanAliases } from '../../server/src/features/projects/aliases.ts';
import { discoverProjects } from '../../server/src/features/projects/discover.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
const temp = () => { const d = tempDir('cards'); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) removeTree(d); });
const write = (root: string, rel: string, data: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };

describe('project card readers', () => {
  it('takes the title and the first paragraph of prose, passing over badges, headings and code', () => {
    const md = '---\ntitle: x\n---\n# Rota Clinic\n\n[![ci](a.svg)](b)\n\n```\ncode\n```\n\nBooking for **clinics**,\nwith [reminders](x).\n\nSecond paragraph.';
    expect(titleOf(md)).toBe('Rota Clinic');
    expect(firstParagraph(md, 200)).toBe('Booking for clinics, with reminders.');
    expect(firstParagraph(md, 10)).toBe('Booking f…');
  });
  it('passes over an unfilled template placeholder', () => {
    expect(firstParagraph('# Kit\n\n{One or two lines: what this is,\nfor whom.}\n\nReal prose here.', 200)).toBe('Real prose here.');
    expect(firstParagraph('# Kit\n\n{Only a placeholder.}', 200)).toBe('');
    expect(firstParagraph('# Kit\n\n{Fill me.}\n\n- (path) - (what lives there)\n- (path)', 200)).toBe('');
    expect(firstParagraph('# Kit\n\n- No secrets,\n  feature flags or limits in code.\n\nThe real summary.', 200)).toBe('The real summary.');
  });

  it('reads technologies from the manifests of several stacks', () => {
    const root = temp();
    write(root, 'package.json', JSON.stringify({ name: '@acme/rota', dependencies: { hono: '1' }, devDependencies: { vitest: '1' } }));
    write(root, 'App/App.csproj', '<Project><ItemGroup><PackageReference Include="Serilog" Version="1"/></ItemGroup></Project>');
    write(root, 'pyproject.toml', '[project]\nname = "tool"\ndependencies = ["requests>=2", "rich"]\n');
    write(root, 'Cargo.toml', '[package]\nname = "crate"\n\n[dependencies]\nserde = "1"\ntokio = { version = "1" }\n');
    write(root, 'go.mod', 'module example.com/acme/svc\n\nrequire github.com/gin-gonic/gin v1.9.0\n');
    write(root, 'pubspec.yaml', 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n  dio: ^5.0.0\n');
    const m = readManifests(root, 16_384, 8);
    expect(m.technologies).toEqual(expect.arrayContaining(['Node.js', 'hono', 'vitest', '.NET', 'Serilog', 'Python', 'requests', 'Rust', 'serde', 'tokio', 'Go', 'gin', 'Flutter', 'dio']));
    expect(m.names).toEqual(expect.arrayContaining(['rota', 'tool', 'crate', 'svc', 'app']));
  });

  it('finds .NET and ASP.NET Core in a layout whose projects sit deeper than one folder', () => {
    const root = temp();
    write(root, 'src/OrdersDemo.slnx', '<Solution />');
    write(root, 'src/Directory.Packages.props', '<Project><ItemGroup><PackageVersion Include="Microsoft.AspNetCore.OpenApi" Version="10.0.0" /><PackageVersion Include="Finbuckle.MultiTenant" Version="9" /></ItemGroup></Project>');
    write(root, 'src/Host/OrdersDemo.Api/OrdersDemo.Api.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>');
    expect(readManifests(root, 16_384, 8).technologies).toEqual(expect.arrayContaining(['.NET', 'ASP.NET Core', 'Finbuckle.MultiTenant']));
    const web = temp();
    write(web, 'Api/Api.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>');
    expect(readManifests(web, 16_384, 8).technologies).toContain('ASP.NET Core');
    const lib = temp();
    write(lib, 'Lib/Lib.csproj', '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Serilog" Version="1"/></ItemGroup></Project>');
    expect(readManifests(lib, 16_384, 8).technologies).not.toContain('ASP.NET Core');
  });

  it('lists entry files that exist, and the words that mark a project out from its file names', () => {
    const root = temp();
    write(root, 'README.md', '# x');
    write(root, 'src/main.ts', '');
    expect(entryFiles(root, null, 8)).toEqual(['README.md', 'src/main.ts']);
    const paths = ['src/booking/slot.ts', 'src/booking/slot-lock.ts', 'src/booking/venue.ts', 'src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts', 'src/f.ts', 'src/g.ts'];
    expect(distinctiveTerms(paths, { max: 3, minLength: 4, commonShare: 0.5, minCount: 2 })).toEqual(['booking', 'slot']);
  });
});

describe('aliases', () => {
  const limits = { count: 3, chars: 10 };
  it('are trimmed and deduped by folded spelling, and held to the limits', () => {
    expect(cleanAliases([' المحاضر ', 'المحاضر', 'Rota', 'rota', ''], limits)).toEqual(['المحاضر', 'Rota']);
    expect(() => cleanAliases(['a', 'b', 'c', 'd'], limits)).toThrow(/at most 3/);
    expect(() => cleanAliases(['x'.repeat(11)], limits)).toThrow(/longer than 10/);
    expect(() => cleanAliases('nope', limits)).toThrow();
  });
});

describe('Find my projects', () => {
  it('lists git repositories and project folders not registered yet, entering neither hidden folders nor node_modules nor a found project', () => {
    const root = temp();
    write(root, 'one/.git/HEAD', '');
    write(root, 'one/inner/package.json', '{}');
    write(root, 'group/two/package.json', '{}');
    write(root, 'group/notes/AGENTS.md', '# notes');
    write(root, 'node_modules/dep/package.json', '{}');
    write(root, '.hidden/x/package.json', '{}');
    write(root, 'deep/a/b/c/d/package.json', '{}');
    write(root, 'done/package.json', '{}');
    const registered = new Set([projectId(canonicalFolder(path.join(root, 'done')))]);
    const r = discoverProjects([root, path.join(root, 'absent')], registered, { depth: 3, limit: 10, roots: 5 });
    expect(r.candidates.map((c) => [path.relative(root, c.path).replace(/\\/g, '/'), c.kind, c.marker])).toEqual(expect.arrayContaining([
      ['one', 'software', '.git'], ['group/two', 'software', 'package.json'], ['group/notes', 'general', 'AGENTS.md'],
    ]));
    expect(r.candidates).toHaveLength(3);
    expect(r.skippedRoots).toHaveLength(1);
    expect(discoverProjects([root], new Set(), { depth: 3, limit: 1, roots: 5 })).toMatchObject({ truncated: true });
  });
});

describe('the grouped kit notice', () => {
  const kit = (id: string, behind: number | null): KitProject => ({ id, name: id, stamp: null, installedOn: '2026-11-01T00:00:00Z', behind, since: [] });
  it('is one item for every project behind, with the list inside, and changes id when the set does', () => {
    const [item] = kitUpdateItems([kit('a', 2), kit('b', 1), kit('c', null)]);
    expect(item.title).toBe('The newer kit is ready for 2 projects');
    expect(item.members?.map((m) => m.projectId)).toEqual(['a', 'b']);
    expect(item.projectId).toBeNull();
    expect(kitUpdateItems([kit('a', 2)])[0].id).not.toBe(item.id);
    expect(kitUpdateItems([kit('a', null)])).toEqual([]);
  });
});
