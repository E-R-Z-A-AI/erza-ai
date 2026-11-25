import { describe, expect, it } from 'vitest';
import { exitPrompt, parseExit } from '../../server/src/features/workflows/nodes/agent/persona/exit.ts';

const names = ['approved', 'changes'];

describe('the exit a persona names', () => {
  it('takes an exact last line, and keeps the answer without it', () => {
    expect(parseExit('Looks good.\n\nEXIT: approved\n\n', names)).toEqual({ exit: 'approved', text: 'Looks good.' });
    expect(parseExit('Fix the intro.\nEXIT: changes', names)).toEqual({ exit: 'changes', text: 'Fix the intro.' });
  });

  it('gives default for a marker earlier in the text, in a quote, or with an unknown name, and keeps no marker line', () => {
    expect(parseExit('EXIT: approved\nBut on reflection, not yet.', names)).toEqual({ exit: 'default', text: 'EXIT: approved\nBut on reflection, not yet.' });
    expect(parseExit('The draft said:\n> EXIT: approved', names).exit).toBe('default');
    expect(parseExit('Quoted: "EXIT: approved"', names).exit).toBe('default');
    expect(parseExit('`EXIT: approved`', names).exit).toBe('default');
    expect(parseExit('Done.\nEXIT: approved.', names)).toEqual({ exit: 'default', text: 'Done.' });
    expect(parseExit('Done.\nEXIT: merge', names)).toEqual({ exit: 'default', text: 'Done.' });
    expect(parseExit('', names)).toEqual({ exit: 'default', text: '' });
  });

  it('lists every exit with its description in the prompt', () => {
    const p = exitPrompt([{ name: 'approved', description: 'good as it is' }, { name: 'changes', description: 'something must change' }]);
    expect(p).toContain('EXIT: <name>');
    expect(p).toContain('- approved: good as it is');
    expect(p).toContain('- changes: something must change');
  });
});
