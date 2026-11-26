import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TemplateCategory, WorkflowDefinition, WorkflowTemplateInfo } from '../../../../contracts/workflows.ts';
import { LOOP_TEMPLATE } from './templates/loop.ts';
import { SDLC_TEMPLATE } from './templates/sdlc.ts';
import { TEAM_TEMPLATES, teamDefinition } from './templates/team.ts';

export interface WorkflowTemplate { id: string; title: string; summary: string; category: TemplateCategory; definition: WorkflowDefinition }

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates');
const SECRET = /\{\{\s*secret\.([A-Za-z_]\w*)\s*\}\}/g;
let loaded: WorkflowTemplate[] | null = null;

export function templates(): WorkflowTemplate[] {
  loaded ??= fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) as WorkflowTemplate);
  return loaded;
}

export const template = (id: string): WorkflowTemplate | undefined => templates().find((t) => t.id === id);

export function templateInfo(t: WorkflowTemplate): WorkflowTemplateInfo {
  const text = JSON.stringify(t.definition);
  const secrets = [...new Set([...text.matchAll(SECRET)].map((m) => m[1]))].map((n) => `secret ${n}`);
  const types = new Set(t.definition.nodes.map((n) => n.type));
  const needs = [...(types.has('model.call') || types.has('knowledge.answer') ? ['a model profile'] : []), ...(types.has('trigger.webhook') ? ['a webhook secret'] : []), ...secrets];
  return { id: t.id, title: t.title, summary: t.summary, category: t.category, steps: t.definition.nodes.length, needs };
}

// Team templates are used through POST /api/workflows/from-team with the personas the person picks; members is the team size limit.
export function teamTemplateInfos(members: number): WorkflowTemplateInfo[] {
  return TEAM_TEMPLATES.map((t) => ({
    id: `team-${t.pattern}`, title: t.title, summary: t.summary, category: 'persona-team', needs: [],
    steps: teamDefinition({ pattern: t.pattern, members: Array.from({ length: t.minPersonas }, (_, i) => ({ id: `p${i}`, name: '', instructions: '' })), rounds: 1 }).nodes.length,
    team: { pattern: t.pattern, minPersonas: t.minPersonas, maxPersonas: Math.min(t.maxPersonas ?? members, members) },
  }));
}

// Used through POST /api/workflows/from-loop with the project and personas the person picks.
export const loopTemplateInfo = (): WorkflowTemplateInfo => ({ ...LOOP_TEMPLATE, category: 'software-delivery', needs: [], steps: 6, loop: true });

// Used through POST /api/workflows/from-sdlc with the project and the builder and reviewer personas the person picks.
export const sdlcTemplateInfo = (): WorkflowTemplateInfo => ({ ...SDLC_TEMPLATE, category: 'software-delivery', needs: [], steps: 10, sdlc: true });
