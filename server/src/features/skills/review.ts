import fs from 'node:fs';
import path from 'node:path';
import type { SkillDisclosure, SkillSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { disclose } from './disclosure.ts';
import { parseSkillHead } from './frontmatter.ts';
import { specWarnings } from './spec.ts';

const BUILTIN_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'TodoWrite', 'Skill', 'AskUserQuestion']);

export const limitsOf = (config: Config) => ({ files: config.skillFileLimit, bytesPerFile: config.fileLimitChars, reported: config.skillDisclosureReported, depth: config.skillDisclosureDepth, scan: config });

export interface ToolNeeds { builtin: string[]; mcp: string[]; unknown: string[] }
export interface SkillReview { version: string | null; compatibility: string | null; allowedTools: string | null; tools: ToolNeeds | null; disclosure: SkillDisclosure; warnings: string[] }

export const allowedToolList = (allowed: string | null | undefined): string[] => (allowed ?? '').split(/[\s,]+(?![^(]*\))/).filter(Boolean);

export function toolNeeds(allowed: string | null): ToolNeeds | null {
  if (!allowed) return null;
  const needs: ToolNeeds = { builtin: [], mcp: [], unknown: [] };
  for (const raw of allowedToolList(allowed)) {
    const name = raw.replace(/\(.*$/, '');
    (BUILTIN_TOOLS.has(name) ? needs.builtin : name.startsWith('mcp__') ? needs.mcp : needs.unknown).push(name);
  }
  return needs;
}

export function reviewSkill(skill: SkillSummary, config: Config): SkillReview {
  const dir = path.dirname(skill.path);
  const head = parseSkillHead(fs.readFileSync(skill.path, 'utf8').slice(0, config.skillHeadChars));
  const allowedTools = head.fields['allowed-tools'] ?? null;
  return {
    version: head.fields.version ?? head.metadata.version ?? null,
    compatibility: head.fields.compatibility ?? null, allowedTools, tools: toolNeeds(allowedTools),
    disclosure: disclose(dir, limitsOf(config)), warnings: specWarnings(head.fields, path.basename(dir)),
  };
}

export const fingerprintOf = (skill: SkillSummary, config: Config): string => disclose(path.dirname(skill.path), limitsOf(config)).fingerprint;
