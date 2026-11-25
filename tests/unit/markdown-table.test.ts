import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
// @ts-expect-error the server project has no jsx setting; the component is rendered to a string here
import { Markdown } from '../../web/src/shared/Markdown.tsx';

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe('tables in model text', () => {
  it('renders a pipe table inside a scrolling region', () => {
    const out = html('Intro\n\n| Name | Count |\n|---|---|\n| a | 1 |\n| b | **2** |\n\nAfter');
    expect(out).toContain('<table');
    expect(out).toContain('overflow-x-auto');
    expect(out).toContain('<th');
    expect(out).toContain('<strong');
    expect(out).not.toContain('|---|');
  });

  it('leaves a lone pipe line as text and does not hang', () => {
    const out = html('| not a table\nnext');
    expect(out).not.toContain('<table');
    expect(out).toContain('not a table');
  });

  it('never turns markup into elements', () => {
    expect(html('| <b>x</b> |\n|---|\n| <i>y</i> |')).not.toContain('<b>');
  });
});
