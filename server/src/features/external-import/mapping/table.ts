import { AGENT } from './agent.ts';
import { CODE } from './code.ts';
import { DATA } from './data.ts';
import { FLOW } from './flow.ts';
import { HTTP } from './http.ts';
import { SERVICE_MAPPINGS } from './services.ts';
import { TRIGGERS } from './triggers.ts';
import type { NodeMapping } from './types.ts';

// Common steps with no ERZA step yet; each stays a marked place with this reason until a module lands.
const WAITING = ['extractFromFile', 'html', 'markdown', 'convertToFile', 'xml', 'readWriteFile', 'compression', 'dataTable', 'linkedIn', 'googleDocs', 'wordpress', 'supabase', 'redis', 'emailSend', 'emailReadImap', 'rssFeedRead', 'crypto', 'dateTime'];

const placeholders: NodeMapping[] = WAITING.map((t) => ({ sourceType: `base.${t}`, erza: null, requires: [], produces: 'one', data: { root: 'state' }, limits: [`ERZA has no step for ${t} yet`] }));

export const MAPPINGS: readonly NodeMapping[] = [...TRIGGERS, ...FLOW, ...DATA, ...HTTP, ...CODE, ...AGENT, ...SERVICE_MAPPINGS, ...placeholders];

const BY_TYPE = new Map(MAPPINGS.map((m) => [m.sourceType, m]));

// "<package>.<type>": a package ending in -base holds the core steps, one ending in chain the AI steps; other packages are community steps.
export function sourceTypeOf(raw: string): string {
  const at = raw.lastIndexOf('.');
  const pkg = at < 0 ? '' : raw.slice(0, at);
  const type = raw.slice(at + 1);
  return `${pkg.endsWith('-base') ? 'base' : /chain$/i.test(pkg) ? 'ai' : 'other'}.${type}`;
}

export const mappingOf = (sourceType: string): NodeMapping | undefined => BY_TYPE.get(sourceType);
export const isStickyNote = (sourceType: string) => sourceType === 'base.stickyNote';

// Models, memories, tools and the like only ever feed an AI step; on their own they are dropped, never a step.
const SUB_STEP = /^(lmChat|lm[A-Z]|embeddings|memory|tool|outputParser|vectorStore|document|textSplitter|retriever)|Tool$/;
export const isSubStepType = (sourceType: string) => SUB_STEP.test(sourceType.slice(sourceType.indexOf('.') + 1));
