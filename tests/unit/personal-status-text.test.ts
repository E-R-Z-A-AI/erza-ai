import { expect, test } from 'vitest';
import { statusText } from '../../server/src/features/personal/answer.ts';

test('a title and a project name in a status line are isolated so an Arabic name cannot reorder the words around it', () => {
  const s = { waiting: [{ title: 'What may ERZA do with بحث السوق?', project: 'بحث السوق', status: null }], waitingTotal: 1, running: [], finished: [] };
  expect(statusText(s as never, 5).text).toContain('\u2068What may ERZA do with بحث السوق?\u2069 (\u2068بحث السوق\u2069)');
});
