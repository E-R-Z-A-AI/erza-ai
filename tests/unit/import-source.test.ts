import { describe, expect, it } from 'vitest';
import { graphOf } from '../../server/src/features/external-import/source/graph.ts';
import { DROPPED, dropSecrets } from '../../server/src/features/external-import/source/scan.ts';
import { ImportRefusal, readSource } from '../../server/src/features/external-import/source/schema.ts';

const limits = { nodes: 10, depth: 24 };
const node = (name: string, parameters: Record<string, unknown> = {}) => ({ name, type: 'acme-nodes-base.noOp', typeVersion: 1, position: [0, 0], parameters });
const refusal = (run: () => unknown): ImportRefusal => { try { run(); } catch (e) { if (e instanceof ImportRefusal) return e; throw e; } throw new Error('not refused'); };

describe('reading a workflow file from another automation tool', () => {
  it('keeps only the name, the steps and their links', () => {
    const read = readSource({ name: 'Orders', id: 'x1', pinData: { A: [{ json: { email: 'real@person.test' } }] }, staticData: { k: 1 }, meta: { m: 1 }, settings: {}, tags: [], nodes: [node('A')], connections: {} }, limits) as Record<string, unknown>;
    expect(Object.keys(read).sort()).toEqual(['connections', 'name', 'nodes']);
    expect(JSON.stringify(read)).not.toContain('real@person.test');
  });

  it('refuses more steps than the cap, too deep a file and a file that is not an export, naming the cap', () => {
    expect(refusal(() => readSource({ nodes: Array.from({ length: 11 }, (_, i) => node(`N${i}`)), connections: {} }, limits)).message).toContain('ACC_EXTERNAL_IMPORT_NODES');
    let deep: unknown = 'x';
    for (let i = 0; i < 30; i++) deep = { deep };
    expect(refusal(() => readSource({ nodes: [node('A', { deep })], connections: {} }, limits)).reason).toBe('too-deep');
    expect(refusal(() => readSource({ steps: [] }, limits)).reason).toBe('invalid');
    expect(refusal(() => readSource({ nodes: [node('A'), node('A')], connections: {} }, limits)).reason).toBe('invalid');
  });

  it('never changes a prototype, whatever keys the file holds', () => {
    const raw = JSON.parse('{"nodes":[{"name":"A","type":"t.x","parameters":{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}}}}],"connections":{"__proto__":{"main":[[{"node":"A","type":"main","index":0}]]},"A":{"main":[[{"node":"constructor","type":"main","index":0}]]}}}');
    const read = readSource(raw, limits);
    graphOf(dropSecrets(read).source);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(read.nodes[0]!.parameters)).toBe(Object.prototype);
  });
});

describe('literal secrets in an imported file', () => {
  it('drops each one and names where it was, never what it was', () => {
    const key = 'sk-' + 'a'.repeat(32);
    const read = readSource({ nodes: [node('Call', { url: `https://api.example.test/v1?key=${key}`, headerParameters: { parameters: [{ name: 'Authorization', value: `Bearer ${'b'.repeat(24)}` }] }, apiKey: 'plainvalue123', jsCode: `const token = "${key}";` })], connections: {} }, limits);
    const { source, dropped } = dropSecrets(read);
    const text = JSON.stringify({ source, dropped });
    expect(text).not.toContain(key);
    expect(text).not.toContain('b'.repeat(24));
    expect(text).not.toContain('plainvalue123');
    expect(dropped.map((d) => d.at).sort()).toEqual(['parameters.apiKey', 'parameters.headerParameters.parameters[0].value', 'parameters.jsCode', 'parameters.url']);
    expect(source.nodes[0]!.parameters.apiKey).toBe(DROPPED);
  });

  it('leaves expressions and credential references alone', () => {
    const read = readSource({ nodes: [{ ...node('Call', { token: '={{ $json.token }}' }), credentials: { headerAuth: { id: '12', name: 'My key' } } }], connections: {} }, limits);
    expect(dropSecrets(read).dropped).toEqual([]);
  });
});

describe('the links of an imported file', () => {
  it('reads main links and turns model, tool and memory links into slots of the step they feed', () => {
    const g = graphOf(readSource({
      nodes: [node('Start'), node('Agent'), node('Model'), node('Tool'), node('Odd')],
      connections: {
        Start: { main: [[{ node: 'Agent', type: 'main', index: 0 }]] },
        Model: { ai_languageModel: [[{ node: 'Agent', type: 'ai_languageModel', index: 0 }]] },
        Tool: { ai_tool: [[{ node: 'Agent', type: 'ai_tool', index: 0 }]] },
        Odd: { weird_kind: [[{ node: 'Agent', type: 'weird_kind', index: 0 }]] },
      },
    }, limits));
    expect(g.main).toEqual([{ from: 'Start', output: 0, to: 'Agent' }]);
    expect(g.sub.get('Agent')?.get('ai_languageModel')).toEqual(['Model']);
    expect([...g.subSteps].sort()).toEqual(['Model', 'Tool']);
    expect(g.unknown.get('Odd')).toEqual(['weird_kind']);
  });
});
