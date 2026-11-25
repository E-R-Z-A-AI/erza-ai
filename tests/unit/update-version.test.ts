import { describe, expect, it } from 'vitest';
import { compareVersions, lockDiffers, type History, type Snapshot } from '../../server/src/features/lifecycle/version.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const build = { commit: A, builtAt: '2026-11-11T10:00:00.000Z' };
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({ git: true, commit: A, subject: 'first', dirty: false, fingerprint: '', build, pageStale: false, ...over });
const none: History = { ahead: 0, behind: 0, shown: [] };

describe('running against on disk', () => {
  it('is the same when commit, changes, page and dependencies all match', () => {
    const r = compareVersions(snap(), snap(), none, 'same');
    expect(r).toMatchObject({ state: 'same', changes: [], commits: { count: 0, shown: [] }, note: null });
    expect(r.summary).toBe('ERZA runs the code in its folder.');
  });

  it('counts newer commits on disk and lists their subjects', () => {
    const shown = [{ hash: 'bbbbbbb', subject: 'Second' }, { hash: 'ccccccc', subject: 'Third' }];
    const r = compareVersions(snap(), snap({ commit: B, build: { ...build, commit: B } }), { ahead: 2, behind: 0, shown }, 'same');
    expect(r).toMatchObject({ state: 'newer', summary: 'A newer ERZA is in its folder: 2 changes', commits: { count: 2, shown } });
    expect(r.changes.map((c) => c.kind)).toEqual(['commits']);
  });

  it('says the folder moved elsewhere when it is not simply ahead, and lists no subjects', () => {
    const r = compareVersions(snap(), snap({ commit: B }), { ahead: 1, behind: 3, shown: [] }, 'same');
    expect(r.changes[0]).toMatchObject({ kind: 'moved' });
    expect(r.changes[0].text).toMatch(/3 commits the folder no longer has/);
    expect(r.summary).toBe('A different ERZA is in its folder');
    expect(r.commits).toEqual({ count: 0, shown: [] });
  });

  it('sees uncommitted changes on disk, and their removal when ERZA started with some', () => {
    const dirty = compareVersions(snap(), snap({ dirty: true, fingerprint: 'f1' }), none, 'same');
    expect(dirty).toMatchObject({ state: 'newer', summary: 'A newer ERZA is in its folder: uncommitted changes' });
    expect(compareVersions(snap({ dirty: true, fingerprint: 'f1' }), snap({ dirty: true, fingerprint: 'f1' }), none, 'same').state).toBe('same');
    const gone = compareVersions(snap({ dirty: true, fingerprint: 'f1' }), snap(), none, 'same');
    expect(gone.changes[0].text).toMatch(/no longer in the folder/);
  });

  it('flags a page build older than the code, or one without a stamp', () => {
    const r = compareVersions(snap(), snap({ pageStale: true }), none, 'same');
    expect(r).toMatchObject({ state: 'newer', summary: "The page build is older than ERZA's code" });
    expect(compareVersions(snap(), snap({ pageStale: true, build: null }), none, 'same').changes[0].text).toMatch(/no build stamp/);
  });

  it('flags changed dependencies, and says so when they cannot be told', () => {
    expect(compareVersions(snap(), snap(), none, 'changed')).toMatchObject({ state: 'newer', summary: "ERZA's dependencies changed" });
    const unknown = compareVersions(snap(), snap(), none, 'unknown');
    expect(unknown.state).toBe('same');
    expect(unknown.note).toMatch(/cannot be told/);
  });

  it('says plainly when the folder is not a git checkout', () => {
    const r = compareVersions(snap({ git: false, commit: null }), snap({ git: false, commit: null }), none, 'same');
    expect(r.state).toBe('same');
    expect(r.note).toMatch(/not a git checkout/);
  });
});

describe('the lock against what node_modules was installed from', () => {
  const lock = { '': {}, 'node_modules/a': { version: '1.0.0' }, 'node_modules/@esbuild/linux-x64': { version: '0.1.0', optional: true } };
  it('matches when every installed package has its locked version, optional ones for other platforms absent', () => {
    expect(lockDiffers(lock, { 'node_modules/a': { version: '1.0.0' } })).toBe(false);
  });
  it('differs on a changed version, a missing package or one the lock no longer has', () => {
    expect(lockDiffers(lock, { 'node_modules/a': { version: '1.1.0' } })).toBe(true);
    expect(lockDiffers(lock, {})).toBe(true);
    expect(lockDiffers(lock, { 'node_modules/a': { version: '1.0.0' }, 'node_modules/b': { version: '2.0.0' } })).toBe(true);
  });
});
