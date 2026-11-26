import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { appRefusal, hasShellState } from '../../cli/app-guard.ts';

describe('installed app guard', () => {
  it('refuses update when the app owns the data, by the server field or the state file', () => {
    expect(appRefusal('update', { desktopApp: true, stateFile: false })).toContain('new installer');
    expect(appRefusal('update', { desktopApp: undefined, stateFile: true })).toContain('new installer');
  });

  it('lets restart through only when the app server restarts itself through the app', () => {
    expect(appRefusal('restart', { desktopApp: true, stateFile: true })).toBeNull();
    expect(appRefusal('restart', { desktopApp: undefined, stateFile: true })).toContain('tray menu');
  });

  it('leaves the checkout flow alone', () => {
    for (const kind of ['update', 'restart'] as const) {
      expect(appRefusal(kind, { desktopApp: false, stateFile: true })).toBeNull();
      expect(appRefusal(kind, { desktopApp: undefined, stateFile: false })).toBeNull();
    }
  });

  it('reads the shell state file in the data folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
    expect(hasShellState(dir)).toBe(false);
    fs.mkdirSync(path.join(dir, 'desktop'));
    fs.writeFileSync(path.join(dir, 'desktop', 'state.json'), '{}');
    expect(hasShellState(dir)).toBe(true);
  });
});
