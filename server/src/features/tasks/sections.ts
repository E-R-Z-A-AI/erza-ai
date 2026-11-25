import type { Section } from '../../../../contracts/api.ts';

const PLACEHOLDER = /^(?:[-*]\s*)?(?:none|n\/a|nothing|no)(?:\s+yet)?\.?$/i;

export function isReal(text: string): boolean {
  const t = text.replace(/<!--[\s\S]*?-->/g, '').trim();
  return t !== '' && !PLACEHOLDER.test(t) && !/^\{[\s\S]*\}$/.test(t);
}

const BLOCKED_HEADINGS = ['blocked', 'scope request', 'open decisions'];

export function blockedReason(contract: Section[], report: Section[], fields: Record<string, string>, limit: number): string | null {
  const named = (list: Section[], h: string) => list.find((s) => s.heading.toLowerCase() === h)?.text ?? '';
  const candidates = [named(contract, 'blocked'), fields.blocked_reason ?? '', fields.reason ?? '', ...BLOCKED_HEADINGS.map((h) => named(report, h))];
  const found = candidates.find(isReal);
  return found ? found.replace(/<!--[\s\S]*?-->/g, '').trim().slice(0, limit) : null;
}

export const INSTRUCTIONS_COPY_HEADING = 'Copy of the owner instructions (written by ERZA, not read back)';

export function sectionText(text: string, heading: string): string {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trimEnd().toLowerCase() === `## ${heading.toLowerCase()}`);
  if (at < 0) return '';
  const end = lines.findIndex((l, i) => i > at && /^##\s/.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n').trim();
}

// Replaces one `## heading` block, or appends it; empty content removes it. A fenced block in the old text stays.
export function setSection(text: string, heading: string, content: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trimEnd().toLowerCase() === `## ${heading.toLowerCase()}`);
  const end = at < 0 ? -1 : lines.findIndex((l, i) => i > at && /^##\s/.test(l));
  const old = at < 0 ? '' : lines.slice(at + 1, end < 0 ? undefined : end).join('\n');
  const fences = old.match(/```[\s\S]*?```/g) ?? [];
  const body = [content.trim(), ...fences].filter(Boolean).join('\n\n');
  const block = body ? [`## ${heading}`, ...body.split('\n'), ''] : [];
  if (at < 0) {
    if (!block.length) return text;
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    return [...lines, '', ...block].join(eol);
  }
  lines.splice(at, (end < 0 ? lines.length : end) - at, ...block);
  return lines.join(eol);
}
