import { dig } from '../mapping.ts';
import { safeHostPattern, type Risk, type ServiceDefinition } from '../definition.ts';

export interface Evidence {
  // One per recorded fixture; body is the recorded answer, so output paths are checked against a real shape.
  fixtures: { action: string; source: 'live' | 'docs'; body?: unknown }[];
  studyFile: boolean;
}
export interface Expected { risks?: Record<string, Risk | null>; untrusted?: string[] }

// Scopes that reach far more than one action needs; a narrower one exists for each.
export const BROAD_SCOPES = [
  'https://www.googleapis.com/auth/drive', 'https://mail.google.com/', 'https://www.googleapis.com/auth/gmail.modify',
  'pages_manage_metadata', 'business_management', 'Mail.ReadWrite', 'Files.ReadWrite.All', 'Sites.ReadWrite.All', 'Directory.ReadWrite.All',
];
const RISKY_WORDS = /^(send|post|publish|share|delete|remove|invite|charge)(-|$)/;
const HEADINGS = ['## Sources', '## Auth', '## Pagination', '## Rate limits', '## Edge cases', '## Where ERZA differs', '## Code copied'];
const MIN_SUMMARY = 40;
const MIN_ACTIONS = 3;
const MIN_EDGE_CASES = 3;

const placeholders = (s: string) => [...s.matchAll(/\{([a-z][a-z0-9_]*)\}/g)].map((m) => m[1]!);

function extractPaths(how: unknown): string[] {
  if (typeof how === 'string') return [how];
  if (!how || typeof how !== 'object') return [];
  return Object.values(how as Record<string, unknown>).flatMap((p) => (typeof p === 'string' ? [p] : p && typeof p === 'object' && 'from' in p ? [String((p as { from: string }).from)] : []));
}

// [] means the service meets the bar; each problem names its rule.
export function qualityProblems(def: ServiceDefinition, evidence: Evidence, expected: Expected = {}): string[] {
  const out: string[] = [];
  const items = [...def.actions.map((a) => ({ id: a.id, summary: a.summary })), ...def.triggers.map((t) => ({ id: t.id, summary: t.summary }))];
  if (!def.setup?.console || !def.setup.steps.length) out.push('Q1: setup.console and at least one setup step are required.');
  if (def.triggers.some((t) => t.kind === 'webhook') && !def.signingSecret) out.push('Q1: a webhook trigger needs a signingSecret entry.');
  if (def.actions.length < MIN_ACTIONS) out.push(`Q2: at least ${MIN_ACTIONS} actions are required.`);
  if (!def.triggers.length && !def.noTriggerReason) out.push('Q3: a trigger or a noTriggerReason is required.');
  for (const i of items) if (!evidence.fixtures.some((f) => f.action === i.id && (f.source === 'live' || f.source === 'docs'))) out.push(`Q4: ${i.id} has no recorded fixture.`);
  for (const a of def.actions) {
    if (a.method === 'DELETE' && a.risky !== 'delete') out.push(`Q5: ${a.id} deletes, so it needs risky "delete".`);
    if (RISKY_WORDS.test(a.id) && !a.risky) out.push(`Q5: ${a.id} reads as risky but sets no risky.`);
    if (expected.risks && (expected.risks[a.id] ?? null) !== (a.risky ?? null)) out.push(`Q5: ${a.id} has risky ${a.risky ?? 'none'}, expected ${expected.risks[a.id] ?? 'none'}.`);
  }
  if (expected.risks) for (const [id, risk] of Object.entries(expected.risks)) if (risk && !def.actions.some((a) => a.id === id)) out.push(`Q5: the risky action ${id} is expected but missing.`);
  for (const i of items) if (i.summary.length < MIN_SUMMARY) out.push(`Q6: ${i.id} needs a summary of ${MIN_SUMMARY} characters or more.`);
  for (const [k, s] of Object.entries(def.settings ?? {})) if (!s.example) out.push(`Q6: setting ${k} needs an example.`);
  for (const a of def.actions) for (const [k, p] of Object.entries(a.input.properties)) if (!p.title) out.push(`Q6: ${a.id} input ${k} needs a title.`);
  const d = def.limits?.buckets.default;
  if (!def.noLimitReason && !(d && (d.perMinute || d.perDay))) out.push('Q7: limits with a default bucket (perMinute or perDay) or a noLimitReason are required.');
  for (const a of [...def.actions, ...def.triggers]) {
    if (def.auth.kind !== 'oauth2') continue;
    const scopes = a.scopes ?? [];
    if (scopes.length < 1 || scopes.length > 2) out.push(`Q8: ${a.id} must ask for 1 or 2 scopes.`);
    for (const s of scopes) if (BROAD_SCOPES.includes(s)) out.push(`Q8: ${a.id} asks for the broad scope ${s}.`);
  }
  if (!evidence.studyFile) out.push('Q9: the study file with the required headings is missing.');
  const code = def.transport === 'code';
  if (!code && !/^https:\/\//i.test(def.baseUrl)) out.push('Q10: the base URL must be HTTPS.');
  if (code && !def.network) out.push('Q10: a code connector must declare network.');
  const baseHost = def.baseUrl.replace(/^[a-z]+:\/\//i, '').split('/')[0]!;
  for (const p of new Set([...placeholders(baseHost), ...(def.network?.hosts ?? []).flatMap(placeholders)])) {
    const pattern = def.settings?.[p]?.pattern;
    if (!pattern || !safeHostPattern(pattern)) out.push(`Q10: host setting ${p} needs a pattern that refuses /, @, : and spaces.`);
  }
  for (const id of expected.untrusted ?? []) if (def.actions.find((a) => a.id === id)?.untrusted !== true) out.push(`Q11: ${id} returns other people's text, so it needs untrusted: true.`);
  for (const a of def.actions) {
    const body = evidence.fixtures.find((f) => f.action === a.id)?.body;
    for (const p of extractPaths(a.output?.extract)) if (dig(body, p) === undefined) out.push(`Q12: ${a.id} extracts ${p}, which is not in its fixture.`);
  }
  return out;
}

// The study's required headings, at least three edge cases, a licence per source, and what was copied.
export function studyProblems(raw: string): string[] {
  // A Windows checkout turns the committed LF into CRLF.
  const text = raw.replace(/\r\n/g, '\n');
  const out: string[] = [];
  for (const h of HEADINGS) if (!new RegExp(`^${h}\\s*$`, 'm').test(text)) out.push(`missing heading ${h}`);
  const section = (h: string) => { const at = text.indexOf(`${h}\n`); if (at < 0) return ''; const rest = text.slice(at + h.length + 1); const next = rest.search(/^## /m); return next < 0 ? rest : rest.slice(0, next); };
  if (section('## Edge cases').split('\n').filter((l) => /^\s*[-*]\s+\S/.test(l)).length < MIN_EDGE_CASES) out.push(`fewer than ${MIN_EDGE_CASES} edge cases`);
  const sources = section('## Sources').split('\n').filter((l) => /^\s*[-*]\s+\S/.test(l));
  if (!sources.length) out.push('no source listed');
  for (const s of sources) if (!/licen[cs]e:\s*\S+/i.test(s)) out.push(`a source has no licence: ${s.trim().slice(0, 60)}`);
  const copied = section('## Code copied').trim();
  if (copied !== 'none' && !/licen[cs]e:\s*\S+/i.test(copied)) out.push('Code copied must be "none" or name a file and its licence');
  return out;
}
