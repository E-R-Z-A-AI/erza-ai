import type { ExportSummary, WorkflowVersion } from '../../../../contracts/workflows.ts';
import type { EnvSchema } from './env-schema.ts';

const NOT_INCLUDED = ['your keys and secret values', 'pinned or sample data', 'run history'];

export function summaryOf(version: WorkflowVersion, schema: EnvSchema, evalCases: number, published: boolean, extra: Pick<ExportSummary, 'audience' | 'release' | 'keyId' | 'deploy' | 'chat'>): ExportSummary {
  const usedBy = (name: string) => version.definition.nodes.filter((n) => new RegExp(`\{\{\s*secret\.${name}\s*\}\}`).test(JSON.stringify(n.config))).map((n) => n.id);
  return {
    version: { id: version.id, number: version.number, contentHash: version.contentHash, published },
    steps: version.definition.nodes.map((n) => ({ id: n.id, type: n.type })),
    secrets: schema.secrets.map((s) => ({ name: s.name, usedBy: usedBy(s.name) })),
    env: schema.env.map((e) => ({ name: e.name })),
    hosts: schema.egressHosts,
    evals: { included: evalCases > 0, cases: evalCases },
    notIncluded: NOT_INCLUDED,
    ...extra,
  };
}
