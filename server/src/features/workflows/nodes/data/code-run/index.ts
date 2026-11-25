import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['code'], reach: (c) => { const g = c as { egressHosts?: string[]; readPaths?: string[]; secrets?: string[] }; return { code: true, hosts: g.egressHosts ?? [], paths: g.readPaths ?? [], secrets: g.secrets ?? [] }; }, exportable: false, reason: 'it needs the code sandbox, which the runner does not ship' } };
