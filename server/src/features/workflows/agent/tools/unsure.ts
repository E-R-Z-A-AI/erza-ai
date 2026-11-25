import { asResult, type AgentToolHandle, type ToolDeps } from './handle.ts';

export const UNSURE_TOOL = 'report_unsure';

export const unsureTool = (d: ToolDeps): AgentToolHandle => ({
  key: UNSURE_TOOL, grantKey: 'report-unsure', source: 'Agent', name: 'report_unsure', approval: 'never', risky: () => false, gate: { kind: 'knowledge' },
  description: 'Call this when you are not confident in your answer: the evidence is missing, conflicting or too thin. Say why in one sentence, then still give your best answer.',
  inputSchema: { type: 'object', properties: { reason: { type: 'string', description: 'Why you are not sure.' } }, required: ['reason'], additionalProperties: false },
  call: async (args) => {
    const reason = (args as { reason?: unknown } | null)?.reason;
    if (typeof reason !== 'string' || !reason.trim()) throw new Error('reason: say why you are not sure.');
    return asResult({ noted: true }, d.outputChars);
  },
});
