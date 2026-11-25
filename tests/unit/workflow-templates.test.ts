import { describe, expect, it } from 'vitest';
import type { WorkflowNode } from '../../contracts/workflows.ts';
import { renderNode, renderText, templatesIn } from '../../server/src/features/workflows/engine/templates.ts';
import { parseChoice } from '../../server/src/features/workflows/nodes/flow/ai_router/step.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';

const lang = celLanguage(2_000);
const scope = { state: { who: 'Sam', n: 3, list: [1, 2], o: { a: 1 } }, inputs: { x: '{{secret.K}}' } };
const evaluate = (e: { src: string }) => lang.compile(e.src).ok ? (lang.compile(e.src) as { ok: true; compiled: { evaluate: (s: unknown, n: number) => unknown } }).compiled.evaluate(scope, 1_000) : (() => { throw new Error('bad'); })();

describe('template rendering', () => {
  it('renders expressions into text, objects as JSON, and nothing for null', () => {
    expect(renderText('Hi {{ state.who }}! {{ state.n + 1 }} {{state.list}} {{ state.o }}', evaluate)).toBe('Hi Sam! 4 [1,2] {"a":1}');
    expect(renderText('plain', evaluate)).toBe('plain');
  });

  it('leaves {{secret.NAME}} for the vault and breaks a reference that arrives through data', () => {
    expect(renderText('k={{secret.KEY}} {{ secret.OTHER }}', evaluate)).toBe('k={{secret.KEY}} {{ secret.OTHER }}');
    expect(renderText('{{ inputs.x }}', evaluate)).toBe('{ {secret.K}}');
  });

  it('refuses a result over the limit and a template that does not read', () => {
    expect(() => renderText('{{ state.who }}', evaluate, 2)).toThrow('at most 2');
    expect(() => renderText('{{ + }}', evaluate)).toThrow();
  });

  it('renders every string of a node config but not expressions, and not the code of a code step', () => {
    const node = { id: 'n', type: 'http.request', config: { url: 'https://x/{{ state.who }}', headers: { a: ['{{ state.n }}'] }, value: { lang: 'cel', src: '{{ keep }}' }, n: 5 } } as WorkflowNode;
    expect(renderNode(node, evaluate).config).toEqual({ url: 'https://x/Sam', headers: { a: ['3'] }, value: { lang: 'cel', src: '{{ keep }}' }, n: 5 });
    const code = { id: 'c', type: 'code.run', config: { code: 'return {{a:1}}', output: 'o' } } as WorkflowNode;
    expect(renderNode(code, evaluate).config).toEqual({ code: 'return {{a:1}}', output: 'o' });
  });

  it('lists the templates of a text without the secret references', () => {
    expect(templatesIn('{{ a.b }} {{secret.X}} {{profile}} {{ b + 1 }}')).toEqual(['a.b', 'b + 1']);
  });
});

describe('template validation', () => {
  const def = (config: Record<string, unknown>, state: Record<string, unknown> = { out: { schema: {}, reducer: 'last' } }) => ({
    schemaVersion: 1, inputs: {}, outputs: {}, state, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'm', type: 'model.call', config: { profileId: 'p', output: 'out', prompt: 'x', ...config } }, { id: 'end', type: 'flow.end', config: {} }],
    edges: [{ from: 'start', fromPort: 'next', to: 'm', toPort: 'in' }, { from: 'm', fromPort: 'next', to: 'end', toPort: 'in' }],
  });
  const messages = (d: unknown) => validateWorkflow(d, lang).issues.filter((i) => i.level === 'error').map((i) => i.message);

  it('accepts templates that read state and inputs', () => {
    expect(messages(def({ prompt: 'Hello {{ inputs.name }} {{ state.out }}' }))).toEqual([]);
  });

  it('reports a template that does not read, reads an unwritten state key, or reads another name', () => {
    expect(messages(def({ prompt: '{{ + }}' })).join()).toContain('does not read');
    expect(messages(def({ prompt: '{{ state.nope }}' })).join()).toContain('state "nope"');
    expect(messages(def({ prompt: '{{ item + 1 }}' })).join()).toContain('reads "item"');
  });

  it('a map step may read item and index in its input expressions, other steps may not', () => {
    const map = (src: string) => ({
      ...def({}), nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'm', type: 'flow.map', config: { items: { lang: 'cel', src: 'inputs.l' }, workflowId: 'w', input: { a: { lang: 'cel', src } }, output: 'out' } }, { id: 'end', type: 'flow.end', config: {} }],
    });
    expect(messages(map('item + index'))).toEqual([]);
    expect(messages(map('other'))).not.toEqual([]);
  });
});

describe('AI router answers', () => {
  const names = ['refund', 'question'];
  it('takes a listed case from JSON or a bare name, and default from anything else', () => {
    expect(parseChoice('{"case":"refund","reason":"money"}', names)).toEqual({ chosen: 'refund', reason: 'money' });
    expect(parseChoice('Sure! {"case":"question"} done', names)).toEqual({ chosen: 'question', reason: '' });
    expect(parseChoice(' refund ', names).chosen).toBe('refund');
    for (const bad of ['', 'maybe', '{"case":"other"}', '{"case":5}', '{oops']) expect(parseChoice(bad, names).chosen).toBe('default');
  });
});
