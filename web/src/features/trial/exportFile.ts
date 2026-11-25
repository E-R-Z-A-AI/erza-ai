import type { TrialExport } from '../../../../contracts/api.ts';

const cell = (v: string | number | boolean | null | undefined) => {
  const text = v == null ? '' : String(v);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// One row per measure and scope: the raw value and the count behind it, never a percentage. ERZA's reading of each
// finished session follows as rows of its own, with the facts it stood on and the person's mark beside it.
export function trialCsv(e: TrialExport): string {
  const head = ['scope', 'project_id', 'period_from', 'period_to', 'section', 'measure', 'label', 'unit', 'value', 'count', 'enough', 'previous_value', 'previous_count', 'session_id', 'reading', 'decided_by', 'facts', 'mark'];
  const rows = e.scopes.flatMap((s) => s.sections.flatMap((sec) => sec.measures.map((m) =>
    [s.projectName, s.projectId, e.from, e.to, sec.id, m.id, m.label, m.unit, m.now.value, m.now.count, m.now.enough, m.previous?.value, m.previous?.count].map(cell).join(','))));
  const readings = e.readings.map((r) =>
    [r.projectName, r.projectId, e.from, e.to, 'reading', null, r.title, null, null, null, null, null, null, r.sessionId, r.reading?.reading, r.reading?.decidedBy, r.reading?.facts.map((f) => f.text).join('; '), r.mark?.mark].map(cell).join(','));
  return [head.join(','), ...rows, ...readings].join('\r\n') + '\r\n';
}

export function saveFile(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
