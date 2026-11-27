import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: class {}, shell: {} }));
const { guardSession } = await import('../../desktop/window.ts');

it('lets ERZA\'s own page show notifications and use the microphone, and refuses the rest', () => {
  let ask: (c: unknown, p: string, done: (ok: boolean) => void, d: unknown) => void = () => {};
  let check: (c: unknown, p: string, origin: string) => boolean = () => false;
  guardSession({ setPermissionRequestHandler: (h: typeof ask) => { ask = h; }, setPermissionCheckHandler: (h: typeof check) => { check = h; } } as never, () => 'http://127.0.0.1:4517');
  const asked = (permission: string, url: string, extra = {}) => { let out = false; ask(null, permission, (ok) => { out = ok; }, { requestingUrl: url, ...extra }); return out; };
  expect(asked('notifications', 'http://127.0.0.1:4517/#/inbox')).toBe(true);
  expect(asked('notifications', 'https://evil.example/')).toBe(false);
  expect(asked('media', 'http://127.0.0.1:4517/', { mediaTypes: ['audio'] })).toBe(true);
  expect(asked('media', 'http://127.0.0.1:4517/', { mediaTypes: ['video'] })).toBe(false);
  expect(asked('geolocation', 'http://127.0.0.1:4517/')).toBe(false);
  expect(check(null, 'notifications', 'http://127.0.0.1:4517')).toBe(true);
  expect(check(null, 'notifications', 'https://evil.example')).toBe(false);
  expect(check(null, 'geolocation', 'http://127.0.0.1:4517')).toBe(false);
});
