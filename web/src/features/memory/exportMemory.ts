import type { MemoryResponse } from '../../../../contracts/api.ts';
import { KIND_LABEL } from './model.ts';

export function memoryMarkdown(data: MemoryResponse, projectName: (id: string | null) => string): string {
  const entries = data.entries.map((e) => `### ${KIND_LABEL[e.kind]} · ${projectName(e.projectId)} · ${e.createdAt.slice(0, 10)}\n\n${e.text}${e.why ? `\n\nWhy: ${e.why}` : ''}${e.alternative ? `\n\nNot chosen: ${e.alternative}` : ''}`);
  return ['# ERZA memory', '## About you', data.identity.trim() || '(empty)', '## Remembered', ...(entries.length ? entries : ['(nothing)'])].join('\n\n') + '\n';
}

export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}
