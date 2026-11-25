import { describe, expect, it } from 'vitest';
import { MAPPINGS, mappingOf, sourceTypeOf } from '../../server/src/features/external-import/mapping/table.ts';
import { registryDeps } from '../../server/src/features/external-import/convert/registry.ts';
import { convert, nodeOf } from './import-support.ts';

const step = (name: string, type: string, parameters: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ name, type: `acme-nodes-base.${type}`, typeVersion: 1, position: [0, 0], parameters, ...extra });
const chain = (...names: string[]) => Object.fromEntries(names.slice(0, -1).map((n, i) => [n, { main: [[{ node: names[i + 1], type: 'main', index: 0 }]] }]));

describe('the mapping table', () => {
  it('has one entry per common step type', () => {
    const types = ['manualTrigger', 'scheduleTrigger', 'webhook', 'respondToWebhook', 'formTrigger', 'set', 'if', 'switch', 'merge', 'noOp', 'stopAndError', 'splitInBatches', 'splitOut', 'aggregate', 'filter', 'sort', 'limit', 'removeDuplicates', 'summarize', 'code', 'httpRequest', 'executeWorkflow', 'wait', 'gmail', 'slack', 'telegram', 'googleSheets', 'notion', 'github', 'airtable', 'hubspot', 'postgres', 'extractFromFile', 'html', 'markdown', 'convertToFile', 'xml', 'dataTable', 'linkedIn', 'googleDocs', 'wordpress', 'supabase', 'redis'];
    for (const t of types) expect(mappingOf(`base.${t}`), t).toBeDefined();
    for (const t of ['agent', 'chainLlm', 'chatTrigger']) expect(mappingOf(`ai.${t}`), t).toBeDefined();
    expect(new Set(MAPPINGS.map((m) => m.sourceType)).size).toBe(MAPPINGS.length);
  });

  it('every type a translation may emit is listed in its requires, and exists in this build', () => {
    for (const m of MAPPINGS) for (const r of m.requires) expect(registryDeps.has(r), `${m.sourceType} needs ${r}`).toBe(true);
  });

  it('reads the family from the package, so community steps never borrow a core mapping', () => {
    expect(sourceTypeOf('acme-nodes-base.httpRequest')).toBe('base.httpRequest');
    expect(sourceTypeOf('@acme/acme-nodes-chain.agent')).toBe('ai.agent');
    expect(sourceTypeOf('acme-community-pack.httpRequest')).toBe('other.httpRequest');
  });

  it('turns a type with no entry into a marked place that keeps the links around it', () => {
    const { definition, report } = convert({ nodes: [step('Start', 'manualTrigger'), step('Odd', 'brandNewThing'), step('Wait', 'wait', { amount: 1, unit: 'hours' })], connections: chain('Start', 'Odd', 'Wait') });
    expect(nodeOf(definition, 'Odd').config).toEqual({ sets: [{ key: 'odd', value: { lang: 'cel', src: 'todo.n1' } }] });
    expect(definition.edges.map((e) => `${e.from}->${e.to}`)).toEqual(expect.arrayContaining(['Start->Odd', 'Odd->Wait']));
    expect(report.nodes[1]).toMatchObject({ outcome: 'placeholder', notes: [expect.stringContaining('base.brandNewThing')] });
  });

  it('a step whose ERZA module is missing becomes a marked place naming it, and converts once the module is there', () => {
    const raw = { nodes: [step('Start', 'manualTrigger'), step('Top', 'limit', { maxItems: 5 })], connections: chain('Start', 'Top') };
    const without = convert(raw, { has: (t) => t !== 'data.transform' && registryDeps.has(t) });
    expect(without.report.nodes[1]).toMatchObject({ outcome: 'placeholder', notes: [expect.stringContaining('data.transform')] });
    const withIt = convert(raw);
    expect(nodeOf(withIt.definition, 'Top')).toMatchObject({ type: 'data.transform', config: { input: { lang: 'cel', src: 'inputs' }, output: 'top', transform: { mode: 'limit', count: 5, from: 'start' } } });
  });

  it('a translator that throws marks only its own step, never the whole import', () => {
    const { report } = convert({ nodes: [step('Start', 'manualTrigger'), step('Bad', 'switch', { mode: 'rules', rules: { values: 'not a list' } })], connections: chain('Start', 'Bad') });
    expect(report.nodes[1]!.outcome).toBe('placeholder');
  });

  it('maps a switch to a router with one case per rule and a default for the fallback', () => {
    const rules = { values: [{ conditions: { conditions: [{ leftValue: '={{ $json.kind }}', rightValue: 'a', operator: { operation: 'equals' } }] } }, { conditions: { conditions: [{ leftValue: '={{ $json.kind }}', rightValue: 'b', operator: { operation: 'equals' } }] } }] };
    const { definition } = convert({ nodes: [step('Start', 'manualTrigger'), step('Pick', 'switch', { rules, options: { fallbackOutput: 'extra' } })], connections: chain('Start', 'Pick') });
    expect(nodeOf(definition, 'Pick').config).toEqual({ cases: ['case1', 'case2'] });
    expect(definition.edges.filter((e) => e.from === 'Pick').map((e) => [e.fromPort, e.when?.src])).toEqual([['case1', '(inputs.kind == "a")'], ['case2', '(inputs.kind == "b")'], ['default', undefined]]);
  });
});
