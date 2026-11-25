import { conditionOf } from './conditions.ts';
import { listOf, NotMapped, param, type NodeMapping, type Port } from './types.ts';

const UNITS = new Set(['seconds', 'minutes', 'hours', 'days']);

export const FLOW: readonly NodeMapping[] = [
  {
    sourceType: 'base.if', erza: 'flow.router', requires: ['flow.router'], produces: 'one', data: 'passes', limits: ['comparisons the library lacks become marked places'],
    translate: (n, cx) => ({ node: { type: 'flow.router', config: { cases: ['yes'] } }, ports: { 0: { port: 'yes', when: conditionOf(n.parameters, 'conditions', cx) }, 1: { port: 'default' } } }),
  },
  {
    sourceType: 'base.switch', erza: 'flow.router', requires: ['flow.router'], produces: 'one', data: 'passes', limits: ['rules mode only'],
    translate: (n, cx) => {
      const p = n.parameters;
      if (param(p, 'mode') === 'expression') throw new NotMapped('it picks its output with a computed number, which has no counterpart');
      const rules = listOf(param(p, 'rules.values') ?? param(p, 'rules.rules'));
      if (!rules.length) throw new NotMapped('it has no rule this import can read');
      const ports: Record<number, Port> = {};
      const cases = rules.map((rule, i) => {
        const port = `case${i + 1}`;
        const when = rule.conditions !== undefined ? conditionOf(rule, `rules[${i}]`, cx) : rule.value2 !== undefined ? cx.todo('an older switch rule compares one value, which is not translated yet') : cx.todo('it has no condition this import can read');
        ports[i] = { port, when };
        return port;
      });
      const fallback = String(param(p, 'options.fallbackOutput') ?? param(p, 'fallbackOutput') ?? 'none');
      if (fallback === 'extra') ports[rules.length] = { port: 'default' };
      else if (/^\d+$/.test(fallback)) return { node: { type: 'flow.router', config: { cases } }, ports, changed: true, notes: ['when no rule holds it went to one of its outputs; here it ends'] };
      return { node: { type: 'flow.router', config: { cases } }, ports, ...(param(p, 'options.allMatchingOutputs') ? { changed: true, notes: ['it could send an item down every rule that holds; ERZA takes the first'] } : {}) };
    },
  },
  {
    sourceType: 'base.merge', erza: 'flow.join', requires: ['flow.join'], produces: 'one', data: 'passes', limits: ['append, combine and choose-branch modes only'],
    translate: (n) => {
      const mode = String(param(n.parameters, 'mode') ?? 'append');
      if (!['append', 'combine', 'chooseBranch', 'mergeByIndex', 'mergeByKey', 'multiplex', 'passThrough', 'wait'].includes(mode)) throw new NotMapped(`its "${mode}" mode has no counterpart`);
      return { node: { type: 'flow.join', config: { wait: 'all' } }, ...(mode === 'append' || mode === 'chooseBranch' || mode === 'wait' || mode === 'passThrough' ? {} : { changed: true, notes: ['it combined the items of its branches; here it waits for both, and later steps read each branch\'s own step'] }) };
    },
  },
  { sourceType: 'base.noOp', erza: 'pass-through', requires: [], produces: 'one', data: 'passes', limits: ['it becomes no step'], translate: () => ({ node: null }) },
  {
    sourceType: 'base.stopAndError', erza: 'flow.end', requires: ['flow.end'], produces: 'none', data: 'passes', limits: ['the run ends without an error'],
    translate: () => ({ node: { type: 'flow.end', config: {} }, changed: true, notes: ['it stopped the run with an error; here the run ends'] }),
  },
  {
    sourceType: 'base.splitInBatches', erza: 'flow.foreach', requires: ['flow.foreach'], produces: 'one', data: { root: 'state' }, lists: true, limits: ['one item at a time only'],
    translate: (n, cx) => {
      if ((n.typeVersion ?? 1) < 3) throw new NotMapped('it is the older loop form, which this import does not read');
      const size = Number(param(n.parameters, 'batchSize') ?? 1);
      if (size !== 1) throw new NotMapped(`it takes ${size} items at a time; ERZA goes one item at a time`);
      return { node: { type: 'flow.foreach', config: { items: { lang: 'cel', src: cx.input() }, item: cx.key } }, ports: { 0: { port: 'done' }, 1: { port: 'body' } } };
    },
  },
  {
    sourceType: 'base.wait', erza: 'flow.wait', requires: ['flow.wait'], produces: 'one', data: 'passes', limits: ['a time or a duration only'],
    translate: (n, cx) => {
      const p = n.parameters;
      const resume = String(param(p, 'resume') ?? 'timeInterval');
      if (resume === 'specificTime') return { node: { type: 'flow.wait', config: { until: cx.expression(param(p, 'dateTime'), 'dateTime') } } };
      if (resume !== 'timeInterval') throw new NotMapped('it waited for a call or a form, which an import does not convert');
      const amount = Number(param(p, 'amount') ?? 1);
      const unit = String(param(p, 'unit') ?? 'hours');
      if (!Number.isInteger(amount) || amount < 1 || !UNITS.has(unit)) throw new NotMapped('its wait is not a whole number of seconds, minutes, hours or days');
      return { node: { type: 'flow.wait', config: { duration: { amount, unit } } } };
    },
  },
  {
    sourceType: 'base.executeWorkflow', erza: 'flow.subworkflow', requires: ['flow.subworkflow'], produces: 'one', data: { root: 'state' }, limits: ['the person picks the ERZA workflow'],
    translate: (n, cx) => {
      const given = param(n.parameters, 'workflowInputs.value');
      const inputs: Record<string, { lang: 'cel'; src: string }> = {};
      if (given && typeof given === 'object' && !Array.isArray(given)) for (const [k, v] of Object.entries(given)) inputs[k] = cx.expression(v, `inputs.${k}`);
      const workflowId = { lang: 'cel' as const, src: cx.todo('pick the ERZA workflow this step runs') };
      return { node: { type: 'flow.subworkflow', config: { workflowId, ...(Object.keys(inputs).length ? { inputs } : {}), output: cx.key } }, changed: true };
    },
  },
];
