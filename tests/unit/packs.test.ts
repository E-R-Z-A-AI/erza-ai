import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SkillSummary } from '../../contracts/api.ts';
import { loadManifests, pinned, sourceFolder } from '../../server/src/features/packs/manifests.ts';
import { findOverlaps } from '../../server/src/features/packs/overlaps.ts';
import { pluginContents } from '../../server/src/features/packs/plugins.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const SHA = 'a'.repeat(40);

const manifest = (over: Record<string, unknown> = {}, source: Record<string, unknown> = {}) => ({
  id: 'fixture', name: 'Fixture', purpose: 'p', license: 'MIT', attribution: 'a', requirements: [], acceptance: [], review: { status: 'unreviewed' },
  sources: [{ repo: 'https://github.com/acme/skills', commit: SHA, licenseFile: 'LICENSE', skills: [{ path: 'skills/one', license: 'MIT' }], ...source }],
  ...over,
});

function load(...manifests: unknown[]): () => unknown {
  const dir = tempDir('manifests');
  manifests.forEach((m, i) => write(path.join(dir, `m${i}.json`), JSON.stringify(m)));
  return () => loadManifests(dir);
}

describe('pack manifests', () => {
  it('loads every manifest shipped with the app', () => {
    const shipped = loadManifests(loadConfig(isolatedEnv(tempDir('cfg'))).packManifestDir);
    expect(shipped.length).toBeGreaterThan(0);
    expect(shipped.every((p) => p.sources.every((s) => s.repo.startsWith('https://github.com/')))).toBe(true);
  });

  it('loads a valid manifest and tells pinned from unpinned', () => {
    const [pack] = load(manifest())() as ReturnType<typeof loadManifests>;
    expect(pinned(pack)).toBe(true);
    expect(sourceFolder(pack.sources[0])).toBe('acme-skills');
    const [open] = load(manifest({}, { commit: '' }))() as ReturnType<typeof loadManifests>;
    expect(pinned(open)).toBe(false);
  });

  it.each([
    ['an id with capitals', manifest({ id: 'Fixture' }), /id must be lowercase/],
    ['a missing name', manifest({ name: '' }), /name is required/],
    ['requirements that are not text', manifest({ requirements: [1] }), /lists of text/],
    ['a reviewed pack without a date', manifest({ review: { status: 'reviewed' } }), /review must be/],
    ['no sources', manifest({ sources: [] }), /at least one source/],
    ['an http repository', manifest({}, { repo: 'http://github.com/acme/skills' }), /not an https GitHub repository URL/],
    ['a repository elsewhere', manifest({}, { repo: 'https://gitlab.com/acme/skills' }), /not an https GitHub repository URL/],
    ['a file repository', manifest({}, { repo: 'file:///c:/repo' }), /not an https GitHub repository URL/],
    ['an argument in the URL', manifest({}, { repo: 'https://github.com/acme/skills --upload-pack=x' }), /not an https GitHub repository URL/],
    ['a short commit', manifest({}, { commit: 'abc123' }), /full 40-character SHA/],
    ['a license file outside', manifest({}, { licenseFile: '../LICENSE' }), /licenseFile must be a path inside/],
    ['a skill path that climbs', manifest({}, { skills: [{ path: 'skills/../../x', license: 'MIT' }] }), /every skill needs a path inside/],
    ['an absolute skill path', manifest({}, { skills: [{ path: '/etc', license: 'MIT' }] }), /every skill needs a path inside/],
    ['no skills', manifest({}, { skills: [] }), /every skill needs/],
    ['a tree that is not a hash', manifest({}, { skills: [{ path: 'skills/one', license: 'MIT', tree: 'zzz' }] }), /tree must be a git hash/],
    ['scripts that is not a flag', manifest({}, { skills: [{ path: 'skills/one', license: 'MIT', scripts: 'yes' }] }), /scripts true or false/],
  ])('refuses %s', (_what, m, problem) => {
    expect(load(m)).toThrow(problem);
  });

  it('refuses a repository listed twice and two manifests with one id', () => {
    const twice = manifest();
    twice.sources = [twice.sources[0], { ...twice.sources[0], commit: 'b'.repeat(40) }];
    expect(load(twice)).toThrow(/each repository may appear once/);
    expect(load(manifest(), manifest())).toThrow(/share an id/);
  });
});

describe('plugin contents', () => {
  it('reads hooks, MCP servers, commands and skills, inline or from files, without running anything', () => {
    const root = tempDir('plugins');
    const inline = path.join(root, 'inline');
    write(path.join(inline, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'inline-plugin', version: '1.2.0', hooks: { PreToolUse: [], description: 'x' }, mcpServers: { tracker: { command: 'x' } } }));
    write(path.join(inline, 'commands/review.md'), '# review');
    write(path.join(inline, 'commands/notes.txt'), 'not a command');

    const files = path.join(root, 'files');
    write(path.join(files, '.claude-plugin/plugin.json'), JSON.stringify({ hooks: './config/hooks.json', mcpServers: ['./config/mcp.json', '../escape.json'], commands: './extra' }));
    write(path.join(files, 'config/hooks.json'), JSON.stringify({ hooks: { Stop: [], SessionStart: [] } }));
    write(path.join(files, 'hooks/hooks.json'), JSON.stringify({ PostToolUse: [] }));
    write(path.join(files, 'config/mcp.json'), JSON.stringify({ mcpServers: { db: {} } }));
    write(path.join(files, '.mcp.json'), JSON.stringify({ search: {} }));
    write(path.join(root, 'escape.json'), JSON.stringify({ mcpServers: { outside: {} } }));
    write(path.join(files, 'extra/ship.md'), '# ship');
    write(path.join(files, 'skills/one/SKILL.md'), '---\nname: one\n---\n');
    write(path.join(files, 'skills/two/SKILL.md'), '---\nname: two\n---\n');
    fs.mkdirSync(path.join(files, 'skills/empty'), { recursive: true });

    const broken = path.join(root, 'broken');
    write(path.join(broken, '.claude-plugin/plugin.json'), '{ not json');
    write(path.join(broken, '.mcp.json'), '{ also not json');

    const old = path.join(root, 'old');
    write(path.join(old, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'files-plugin-old' }));

    const manifestFile = path.join(root, 'installed_plugins.json');
    write(manifestFile, JSON.stringify({ plugins: {
      'inline-plugin@market': [{ installPath: inline, lastUpdated: '2026-01-01' }],
      'files-plugin@market': [{ installPath: old, lastUpdated: '2026-01-01' }, { installPath: files, lastUpdated: '2026-06-01' }],
      'broken@market': [{ installPath: broken }],
      'nothing@market': [{ lastUpdated: '2026-01-01' }],
    } }));
    const config = loadConfig({ ...isolatedEnv(tempDir('plugin-data')), ACC_PLUGIN_MANIFEST: manifestFile });
    const { plugins, errors } = pluginContents(config);
    expect(errors).toEqual([]);
    expect(plugins.map((p) => p.key)).toEqual(['broken@market', 'files-plugin@market', 'inline-plugin@market']);
    const [bad, fromFiles, fromInline] = plugins;
    expect(fromInline).toMatchObject({ name: 'inline-plugin', version: '1.2.0', path: inline, hooks: ['PreToolUse'], mcpServers: ['tracker'], commands: ['/review'], skills: 0, problems: [] });
    expect(fromFiles).toMatchObject({ name: 'files-plugin', version: null, path: files, hooks: ['PostToolUse', 'SessionStart', 'Stop'], mcpServers: ['db', 'search'], commands: ['/ship'], skills: 2, problems: [] });
    expect(bad.name).toBe('broken');
    expect(bad.problems).toHaveLength(2);
    expect(bad.problems.join(' ')).toMatch(/plugin\.json: .*\.mcp\.json: /s);
  });

  it('reports an unreadable plugin list and treats a missing one as empty', () => {
    const dir = tempDir('plugin-list');
    const file = path.join(dir, 'installed_plugins.json');
    expect(pluginContents(loadConfig({ ...isolatedEnv(dir), ACC_PLUGIN_MANIFEST: file }))).toEqual({ plugins: [], errors: [] });
    write(file, '{ nope');
    expect(pluginContents(loadConfig({ ...isolatedEnv(dir), ACC_PLUGIN_MANIFEST: file })).errors[0]).toMatch(/Installed plugins could not be read/);
  });
});

describe('overlaps', () => {
  const skill = (name: string, description: string, scope = 'user'): SkillSummary => ({ id: `${scope}:${name}`, name, description, scope, collection: scope, path: `/skills/${scope}/${name}` }) as unknown as SkillSummary;
  const config = (env: Record<string, string> = {}) => loadConfig({ ...isolatedEnv(tempDir('overlap')), ...env });
  const skills = [
    skill('pdf-tools', 'Use when the user wants to extract tables from PDF invoices quickly'),
    skill('pdf-reader', 'Use when the user wants to extract tables from PDF invoices accurately'),
    skill('Deploy', 'Use when the user ships the web app', 'user'),
    skill('deploy', 'Use when the user releases a service', 'project'),
    skill('git-commit', 'Use when the user writes'),
    skill('git-blame', 'Use when the user asks'),
    skill('chart-maker', 'Use when the user draws honest charts'),
  ];

  it('groups skills of the same name and skills that say the same thing, ignoring words every skill uses', () => {
    const { groups, truncated } = findOverlaps(skills, config());
    expect(truncated).toBe(false);
    expect(groups.map((g) => ({ reason: g.reason, names: g.skills.map((s) => s.name).sort() }))).toEqual([
      { reason: 'same-name', names: ['Deploy', 'deploy'] },
      { reason: 'similar', names: ['pdf-reader', 'pdf-tools'] },
    ]);
    expect(groups[0].skills[0]).toEqual({ id: 'user:Deploy', name: 'Deploy', scope: 'user', collection: 'user', path: '/skills/user/Deploy' });

    expect(groups.map((g) => g.mergeable)).toEqual([false, true]);
  });

  it('offers no merge for plugin skills and drops similar-looking groups that cannot be merged', () => {
    const figma = [skill('figma-use-figjam', 'Use the figma tool in the FigJam context', 'plugin'), skill('figma-use-slides', 'Use the figma tool in the Slides context', 'plugin')];
    const same = [skill('react-best-practices', 'React performance rules for components', 'user'), skill('react-best-practices', 'React performance rules for components', 'plugin')];
    const { groups } = findOverlaps([...figma, ...same, skill('x1', 'a'), skill('x2', 'b'), skill('x3', 'c'), skill('x4', 'd')], config());
    expect(groups.map((g) => ({ reason: g.reason, mergeable: g.mergeable }))).toEqual([{ reason: 'same-name', mergeable: false }]);
  });

  it('keeps to the group limit and says so', () => {
    const { groups, truncated } = findOverlaps(skills, config({ ACC_OVERLAP_GROUP_LIMIT: '1' }));
    expect(groups).toHaveLength(1);
    expect(truncated).toBe(true);
  });
});
