import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

// A .tsx module is loaded by a computed path: the server project that typechecks tests does not compile JSX.
const UI = '../../web/src/shared/ui.tsx';
const { Bidi } = (await import(UI)) as { Bidi: (p: { children: string; path?: boolean }) => ReturnType<typeof createElement> };

it('a folder path named in Arabic still reads left to right, while Arabic text reads right to left', () => {
  const path = 'D:\work\متجر-Shop';
  expect(renderToStaticMarkup(createElement(Bidi as never, { path: true }, path))).toContain('dir="ltr"');
  expect(renderToStaticMarkup(createElement(Bidi as never, {}, 'متجر'))).toContain('dir="rtl"');
});
