import type { TestCase } from '../../../../../contracts/workflow-tests.ts';
import type { RuntimeBindings } from '../engine/port.ts';
import type { ExpressionLanguage } from '../expression/port.ts';

export function stubBindings(c: TestCase, lang: ExpressionLanguage): RuntimeBindings {
  return {
    lang,
    gate: async () => null,
    card: async () => {},
    runtime: async (req) => { throw new Error(`Step "${req.nodeId}" needs a harness session; mark the case live.`); },
    model: async (req) => {
      const text = c.stubs?.model?.[req.nodeId] ?? c.stubs?.model?.['*'];
      if (text === undefined) throw new Error(`Step "${req.nodeId}" calls a model and the case has no recorded answer for it.`);
      return { text, costUsd: null };
    },
    http: async (req) => {
      const url = String('literal' in req.url ? req.url.literal : req.url.value);
      const hit = c.stubs?.http?.find((s) => url.includes(s.match) && (!s.method || s.method.toUpperCase() === req.method.toUpperCase()));
      if (!hit) throw new Error(`Step "${req.nodeId}" calls ${req.method} ${url} and the case has no recorded answer for it.`);
      const status = hit.status ?? 200;
      return { status, ok: status < 400, headers: {}, body: hit.body ?? null };
    },
  };
}
