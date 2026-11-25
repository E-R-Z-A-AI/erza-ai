import type { NodeModule } from '../../module.ts';
import { hostsIn } from '../../../permissions/scan.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

// A saved profile is listed as a connection, so a step that starts using one, or another one, asks again at publish.
const reach = (config: unknown) => {
  const profile = (config as { profile?: unknown } | null)?.profile;
  return { hosts: hostsIn(config), connections: typeof profile === 'string' ? [{ connectionId: `browser-profile:${profile}`, scopes: ['browser:signed-in'] }] : [] };
};

export const node: NodeModule = { spec, step, sample, traits: { browser: true, needs: ['network'], untrusted: true, riskFor: () => 'send', reach, exportable: false, reason: 'the exported runner carries no browser' } };
