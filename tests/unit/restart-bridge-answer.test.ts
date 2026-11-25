import { describe, expect, it } from 'vitest';
import { bridgeAnswer } from '../../web/src/features/update/bridgeAnswer.ts';

describe('bridgeAnswer', () => {
  it('treats 401 and 403 as the new bridge even if it was never seen down', () => {
    expect(bridgeAnswer({ kind: 'http', status: 401 }, false).back).toBe(true);
    expect(bridgeAnswer({ kind: 'http', status: 403 }, false).back).toBe(true);
  });
  it('keeps waiting on network errors and remembers the bridge went down', () => {
    expect(bridgeAnswer({ kind: 'network' }, false)).toEqual({ back: false, wentDown: true });
  });
  it('accepts a 2xx only after the old bridge was seen gone', () => {
    expect(bridgeAnswer({ kind: 'ok' }, false).back).toBe(false);
    expect(bridgeAnswer({ kind: 'ok' }, true).back).toBe(true);
  });
});
