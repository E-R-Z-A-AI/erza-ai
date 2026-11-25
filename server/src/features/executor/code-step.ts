import type { Config } from '../../shared/config.ts';
import type { Policy } from '../access/index.ts';
import { grantRefusal } from './code-grants.ts';
import { checkReadPaths, codeReadAllowed } from './code-read-paths.ts';
import type { CodeReceipts } from './code-receipts.ts';
import { pickSandbox, refused, type CodeRunResult, type CodeSandbox, type CodeStepSpec } from './code-sandbox.ts';

export interface CodeStepDeps {
  sandboxes: readonly CodeSandbox[];
  receipts: CodeReceipts;
  policy: () => Promise<Policy>;
  // A secret's value by name; null when it is not held. Never read from the host environment.
  secret: (name: string) => string | null;
  config: Config;
  projectRoot: (projectId: string) => string | null;
  // The private hosts a project's steps may reach: its own list, within the owner's.
  privateHosts?: (projectId: string | null) => readonly string[];
}

export async function runCodeStep(deps: CodeStepDeps, ref: { runId: string; nodeId: string; projectId: string | null }, step: CodeStepSpec, inputs: unknown): Promise<CodeRunResult> {
  const root = ref.projectId ? deps.projectRoot(ref.projectId) : null;
  const reads = checkReadPaths(deps.config, step.grants.readPaths, codeReadAllowed(deps.config, root));
  const result = 'refusal' in reads ? refused(step, reads.refusal) : await decide(deps, { ...step, grants: { ...step.grants, readPaths: reads.resolved } }, inputs, ref.projectId);
  deps.receipts.record(ref, step.grants, result);
  return result;
}

async function decide(deps: CodeStepDeps, step: CodeStepSpec, inputs: unknown, projectId: string | null): Promise<CodeRunResult> {
  let policy: Policy;
  try { policy = await deps.policy(); } catch (e) { return refused(step, `The policy for this step could not be resolved (${e instanceof Error ? e.message : String(e)}).`); }
  const denied = grantRefusal(step.grants, policy);
  if (denied) return refused(step, denied);
  const secrets: Record<string, string> = {};
  for (const name of step.grants.secrets) {
    const value = deps.secret(name);
    if (value === null) return refused(step, `Secret ${name} is not available to this step.`);
    secrets[name] = value;
  }
  const picked = await pickSandbox(deps.sandboxes, step);
  if ('refusal' in picked) return refused(step, picked.refusal);
  try { return await picked.sandbox.run(step, inputs, secrets, deps.privateHosts ? { privateHosts: deps.privateHosts(projectId) } : undefined); } catch (e) { return { ...refused(step, `The sandbox failed to run the step: ${e instanceof Error ? e.message : String(e)}`), exitReason: 'error', level: picked.sandbox.level }; }
}
