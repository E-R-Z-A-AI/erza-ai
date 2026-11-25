import path from 'node:path';
import type { SkillSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { SkillLibrary } from './library.ts';

interface Ecosystem { id: string; label: string; manifest: RegExp; extensions: string[]; marker: RegExp }

// The one table: how a project shows an ecosystem (manifest names, source extensions) and how a skill names it.
const ECOSYSTEMS: Ecosystem[] = [
  { id: 'dotnet', label: '.NET', manifest: /\.(sln|slnx|csproj|fsproj|vbproj)$|^global\.json$|^directory\.build\.props$/, extensions: ['cs', 'fs', 'vb', 'razor', 'cshtml'], marker: /\bc#|\bf#|(?:^|[\s(/])\.net\b|\bdotnet\b|\bcsharp\b|\bef core\b|entity framework|\basp\.net|\bnuget\b|\bblazor\b|\bxunit\b|\bnunit\b/ },
  { id: 'dart', label: 'Flutter/Dart', manifest: /^pubspec\.yaml$/, extensions: ['dart'], marker: /\bflutter\b|\bdart\b/ },
  { id: 'js', label: 'JavaScript/TypeScript', manifest: /^package\.json$/, extensions: ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'vue', 'svelte'], marker: /\btypescript\b|\breact\b|\bnext\.?js\b|\bvue\b|\bangular\b|\bsvelte\b|\bnode\.?js\b|\bnpm\b|\bvite\b|\bjest\b|\bvitest\b/ },
  { id: 'python', label: 'Python', manifest: /^(pyproject\.toml|requirements[\w.-]*\.txt|setup\.py|setup\.cfg|pipfile)$/, extensions: ['py', 'ipynb'], marker: /\bpython\b|\bdjango\b|\bflask\b|\bfastapi\b|\bpytest\b|\bpydantic\b/ },
  { id: 'go', label: 'Go', manifest: /^go\.mod$/, extensions: ['go'], marker: /\bgolang\b|\bgo modules?\b/ },
  { id: 'rust', label: 'Rust', manifest: /^cargo\.toml$/, extensions: ['rs'], marker: /\brust\b|\bcargo\b/ },
  { id: 'jvm', label: 'Java/Kotlin', manifest: /^(pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?)$/, extensions: ['java', 'kt', 'kts', 'scala'], marker: /\bjava\b|\bkotlin\b|\bspring boot\b|\bgradle\b|\bmaven\b|\bjetpack compose\b/ },
  { id: 'ruby', label: 'Ruby', manifest: /^gemfile$/, extensions: ['rb'], marker: /\bruby\b/ },
  { id: 'php', label: 'PHP', manifest: /^composer\.json$/, extensions: ['php'], marker: /\bphp\b|\blaravel\b|\bsymfony\b/ },
  { id: 'swift', label: 'Swift', manifest: /^package\.swift$/, extensions: ['swift'], marker: /\bswift\b|\bswiftui\b|\bxcode\b/ },
];
const LABEL = new Map(ECOSYSTEMS.map((e) => [e.id, e.label]));

// A project with no manifest and no code has an empty stack: research, writing and planning projects are left alone.
export function projectStack(files: readonly { path: string; type: string }[], minFiles: number): Set<string> {
  const found = new Set<string>();
  const counts = new Map<string, number>();
  for (const f of files) {
    const name = path.posix.basename(f.path).toLowerCase();
    for (const e of ECOSYSTEMS) {
      if (e.manifest.test(name)) found.add(e.id);
      else if (e.extensions.includes(f.type)) counts.set(e.id, (counts.get(e.id) ?? 0) + 1);
    }
  }
  for (const [id, n] of counts) if (n >= minFiles) found.add(id);
  return found;
}

// A framework listed in passing further down a description ("React", "JavaScript rendering") does not make a framework skill.
export const skillText = (s: Pick<SkillSummary, 'name' | 'description'>, tags = ''): string => `${s.name}\n${s.description.split(/\.(?:\s|$)/)[0]}\n${tags}`;

export function skillStack(text: string): string[] {
  const lower = text.toLowerCase();
  return ECOSYSTEMS.filter((e) => e.marker.test(lower)).map((e) => e.id);
}

export interface StackFit { factor: number; note: string | null }
export type Fit = (skillId: string) => StackFit;
const NEUTRAL: StackFit = { factor: 1, note: null };

// Per project folder: its stack (cached until the file walk changes) and how each skill fits it.
export class SkillStacks {
  private readonly config: Config;
  private readonly library: SkillLibrary;
  private readonly files: (root: string) => readonly { path: string; type: string }[];
  private readonly profiles = new WeakMap<object, Set<string>>();
  private readonly targets = new WeakMap<SkillSummary[], Map<string, string[]>>();

  constructor(config: Config, library: SkillLibrary, files: (root: string) => readonly { path: string; type: string }[]) {
    this.config = config;
    this.library = library;
    this.files = files;
  }

  of(root: string): Set<string> {
    const files = this.files(root);
    let found = this.profiles.get(files);
    if (!found) { found = projectStack(files, this.config.skillStackMinFiles); this.profiles.set(files, found); }
    return found;
  }

  // Null for a project with no stack; skills the person enabled are never demoted.
  fit(root: string, corpus: SkillSummary[], enabled: ReadonlySet<string>): Fit | null {
    const project = this.of(root);
    if (project.size === 0) return null;
    let byId = this.targets.get(corpus);
    if (!byId) {
      byId = new Map(corpus.map((s) => [s.id, skillStack(skillText(s, this.library.graphEntry(s).metadata.tags))]));
      this.targets.set(corpus, byId);
    }
    const { skillStackAbsentFactor: absent, skillStackPresentBoost: boost, skillStackMaxTargets: max } = this.config;
    return (id) => {
      const aims = byId.get(id) ?? [];
      if (aims.length === 0 || aims.length > max) return NEUTRAL;
      const shared = aims.filter((a) => project.has(a));
      if (shared.length) return { factor: 1 + boost, note: `fits this project (${shared.map((a) => LABEL.get(a)).join(', ')})` };
      if (enabled.has(id)) return NEUTRAL;
      return { factor: absent, note: `for ${aims.map((a) => LABEL.get(a)).join(', ')}; this project has none` };
    };
  }
}
