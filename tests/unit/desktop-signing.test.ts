import { describe, expect, it } from 'vitest';
import { ownPrograms, signPlan } from '../../desktop/package/signing.ts';

describe('signing the build', () => {
  const none = { desktopSignThumbprint: null, desktopSignCertFile: null, desktopSignCertPassword: null, desktopSignTimestampUrl: null };

  it('without a certificate the build is unsigned and says so', () => {
    const p = signPlan(none);
    expect(p.signtoolOptions).toBeNull();
    expect(p.warnings.join(' ')).toMatch(/UNSIGNED/);
  });

  it('signs with a certificate from the store, or a file whose password travels only in the environment', () => {
    const store = signPlan({ ...none, desktopSignThumbprint: 'ab cd', desktopSignTimestampUrl: 'https://tsa.example' });
    expect(store.signtoolOptions).toEqual({ signingHashAlgorithms: ['sha256'], certificateSha1: 'ABCD', rfc3161TimeStampServer: 'https://tsa.example', timeStampServer: 'https://tsa.example' });
    expect(store.warnings).toEqual([]);
    const file = signPlan({ ...none, desktopSignCertFile: 'C:/certs/erza.pfx', desktopSignCertPassword: 'secret' });
    expect(JSON.stringify(file.signtoolOptions)).not.toContain('secret');
    expect(file.env).toMatchObject({ WIN_CSC_LINK: 'C:/certs/erza.pfx', WIN_CSC_KEY_PASSWORD: 'secret', ELECTRON_BUILDER_OFFLINE: 'true' });
    expect(file.warnings.join(' ')).toMatch(/time-stamp/);
  });

  it("signs only ERZA's own programs, never node.exe or a package's program", () => {
    const exts = ownPrograms('1.2.3');
    // electron-builder's rule: a listed ending signs, then a "!" ending skips.
    const signed = (file: string) => exts.some((e) => file.endsWith(e)) || !exts.some((e) => e.startsWith('!') && file.endsWith(e.slice(1)));
    for (const f of [String.raw`C:\out\win-unpacked\ERZA.exe`, String.raw`C:\out\ERZA-Setup-1.2.3.exe`, String.raw`C:\out\ERZA-Setup-1.2.3.__uninstaller.exe`]) expect(signed(f), f).toBe(true);
    for (const f of [String.raw`C:\out\win-unpacked\resources\node\node.exe`, String.raw`C:\out\node_modules\@microsoft\mxc-sdk\bin\x64\wxc-exec.exe`, String.raw`C:\x\NotERZA.exe`]) expect(signed(f), f).toBe(false);
  });
});
