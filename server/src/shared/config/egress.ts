import { int, list, note } from './parse.ts';

export interface EgressConfig {
  egressPrivateHosts: string[];
  egressDnsTimeoutMs: number;
}

export function egressConfig(env: NodeJS.ProcessEnv): EgressConfig {
  note('ACC_EGRESS_PRIVATE_HOSTS', 'text', null);
  return {
    egressPrivateHosts: list(env.ACC_EGRESS_PRIVATE_HOSTS).map((h) => h.toLowerCase()),
    egressDnsTimeoutMs: int(env, 'ACC_EGRESS_DNS_TIMEOUT_MS', 5_000, 100),
  };
}
