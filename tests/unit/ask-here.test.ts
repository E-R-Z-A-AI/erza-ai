import { describe, expect, it } from 'vitest';
import { readsAsQuestion } from '../../web/src/features/assistant/readsAsQuestion.ts';
import { toolHint } from '../../server/src/features/agent-tools/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

describe('readsAsQuestion', () => {
  it('suggests a short question in English or Arabic, and not a task or a long text', () => {
    expect(readsAsQuestion('what is this project about', 160)).toBe(true);
    expect(readsAsQuestion('Where are the totals rounded?', 160)).toBe(true);
    expect(readsAsQuestion('ما هو هذا المشروع', 160)).toBe(true);
    expect(readsAsQuestion('المشروع يعمل على ماذا؟', 160)).toBe(true);
    expect(readsAsQuestion('fix the failing tests', 160)).toBe(false);
    expect(readsAsQuestion('', 160)).toBe(false);
    expect(readsAsQuestion('what is this\nand also do the following work', 160)).toBe(false);
    expect(readsAsQuestion(`what is ${'x'.repeat(200)}`, 160)).toBe(false);
  });
});

describe('toolHint', () => {
  const config = loadConfig({});
  it('names only the tools the project has not denied', () => {
    expect(toolHint(config, 'software')).toMatch(/knowledge_search.*file_outline/);
    const hint = toolHint(config, 'software', { file_outline: 'deny' });
    expect(hint).toContain('knowledge_search');
    expect(hint).not.toContain('file_outline');
    expect(toolHint(config, 'software', { knowledge_search: 'deny', file_outline: 'deny' })).toBe('');
    expect(toolHint(config, 'general')).toContain('knowledge_search');
    expect(toolHint(config, 'general')).not.toContain('file_outline');
  });

  it('is off when the text is empty', () => {
    expect(toolHint({ ...config, contextToolHint: '' }, 'software')).toBe('');
  });
});
