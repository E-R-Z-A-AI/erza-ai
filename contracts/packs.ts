import type { SkillDisclosure, SkillMergeDraft, SkillSummary } from './skills.ts';

// A pack is data: skills fetched from pinned commits, only when the person adds it. commit '' means not pinned yet.
// ref: the branch or tag a pack of yours follows; empty for the repository's default branch.
// tree: the git tree hash of the skill folder when it was looked at; a fetch that finds another is refused. scripts: the person turned its scripts on.
export interface PackSkillRef { path: string; license: string; tree?: string; scripts?: boolean }
export interface PackSource { repo: string; commit: string; ref?: string; licenseFile: string | null; skills: PackSkillRef[] }
export type PackReview = { status: 'unreviewed' } | { status: 'reviewed'; date: string };
export interface PackManifest { id: string; name: string; purpose: string; sources: PackSource[]; license: string; attribution: string; requirements: string[]; review: PackReview; acceptance: string[]; origin?: 'yours' }
// fetched: on disk at the pinned commit, waiting for the person to read the disclosure and register it.
export type PackState = 'needs-pinning' | 'available' | 'fetching' | 'fetched' | 'registered' | 'outdated' | 'failed';
export interface PackItem extends PackManifest { state: PackState; error: string | null; registeredAt: string | null; registeredCommits: string[] }
export interface PackSkillReview { repo: string; path: string; name: string; description: string; license: string | null; declaredLicense: string; allowedTools: string | null; disclosure: SkillDisclosure }
export interface PacksResponse { packs: PackItem[] }
export interface PackFetchResponse { pack: PackItem; skills: PackSkillReview[] }
// quarantined: why the skill cannot be added (text that tries to steer an agent, hidden characters).
export interface FoundSkill { path: string; name: string; description: string; license: string; tree: string; quarantined: string | null }
// license: the SPDX name detected in the repository's licence file, or 'not stated'.
export interface PackDiscovery { repo: string; ref: string; commit: string; license: string; licenseFile: string | null; skills: FoundSkill[] }
export interface PackSkillChange { path: string; name: string; status: 'removed' | 'changed' | 'same'; added: string[]; removed: string[]; changed: string[]; newScripts: string[]; newLinks: string[] }
export interface PackUpdateCheck { latest: string; newer: boolean; changes: PackSkillChange[] }
export interface PluginContents { key: string; name: string; version: string | null; path: string; skills: number; mcpServers: string[]; hooks: string[]; commands: string[]; problems: string[] }
export interface PluginsResponse { plugins: PluginContents[]; errors: string[] }
export interface OverlapGroup { reason: 'same-name' | 'similar'; skills: Pick<SkillSummary, 'id' | 'name' | 'scope' | 'collection' | 'path'>[]; mergeable: boolean }
export interface OverlapsResponse { groups: OverlapGroup[]; truncated: boolean }
export type MergeDraft = SkillMergeDraft;
export interface MergeDraftResponse { draft: MergeDraft }
export interface MergeSaveResponse { skill: { id: string; name: string; path: string } }
