import { expect, it } from 'vitest';

// A .tsx module is loaded by a computed path: the server project that typechecks tests does not compile JSX.
const TOAST = '../../web/src/shared/toast.tsx';
interface Shown { key?: string; title: string }
const { dismissToast, hasToast, shownToasts, toast } = (await import(TOAST)) as {
  dismissToast: (key: string) => void; hasToast: (key: string) => boolean; shownToasts: () => readonly Shown[]; toast: (t: Shown) => void;
};

it('a toast with a key replaces the one shown under that key instead of stacking, and goes by its key', () => {
  toast({ key: 'tally', title: '1' });
  toast({ key: 'tally', title: '2' });
  expect(shownToasts().filter((t) => t.key === 'tally').map((t) => t.title)).toEqual(['2']);
  dismissToast('tally');
  expect(hasToast('tally')).toBe(false);
});
