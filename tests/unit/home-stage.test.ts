import { describe, expect, it } from 'vitest';
import { greeting, stageLine, STATE_WORD } from '../../web/src/features/home/stageState.ts';
import { erzaState, holdErza } from '../../web/src/features/voice/erzaState.ts';

describe('ERZA stage state', () => {
  it('shows typing as listening, then thinking after a send, then speaking, listening winning over the rest', () => {
    expect(erzaState()).toBe('idle');
    const typing = holdErza('listening');
    expect(erzaState()).toBe('listening');
    typing();
    const thinking = holdErza('thinking');
    expect(erzaState()).toBe('thinking');
    const speaking = holdErza('speaking');
    expect(erzaState()).toBe('speaking');
    thinking();
    speaking();
    expect(erzaState()).toBe('idle');
  });

  it('names every state', () => {
    expect(Object.values(STATE_WORD)).toEqual(['Idle', 'Listening', 'Thinking', 'Speaking']);
  });

  it('puts her line beside her only while she speaks, or as a remark while idle', () => {
    expect(stageLine('speaking', 'Done.', 'Take your time.')).toBe('Done.');
    expect(stageLine('speaking', null, 'Take your time.')).toBe('Take your time.');
    expect(stageLine('idle', 'Done.', 'Take your time.')).toBe('Take your time.');
    expect(stageLine('idle', 'Done.', null)).toBeNull();
    expect(stageLine('listening', 'Done.', 'Take your time.')).toBeNull();
    expect(stageLine('thinking', 'Done.', 'Take your time.')).toBeNull();
  });
});

describe('greeting', () => {
  it('says only what is true, in plain count words', () => {
    expect(greeting(0, 12)).toBe('Hi. Nothing is running, and 12 things need you.');
    expect(greeting(0, 1)).toBe('Hi. Nothing is running, and 1 thing needs you.');
    expect(greeting(0, 0)).toBe('Hi. Nothing needs you.');
    expect(greeting(2, 0)).toBe('Hi. 2 chats are running.');
    expect(greeting(1, 3)).toBe('Hi. 1 chat is running, and 3 things need you.');
    expect(greeting(0, null)).toBe('Hi. Reading your inbox…');
  });
});
