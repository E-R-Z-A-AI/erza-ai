import { record, text, type Loose } from './stdio-rpc.ts';

export interface AskedMode { approvalPolicy: string; sandbox: string }

export class ModeMismatchError extends Error {}

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

// The app-server answers with a policy string and a tagged sandbox object ({ type: 'dangerFullAccess' }); older ones echo the request's strings.
const reported = (v: unknown): string => (typeof v === 'string' ? v : kebab(text(record(v).type) || (record(v).granular ? 'granular' : '')));

// null: confirmed as asked. unverified: Codex reported neither field, so nothing is claimed; an unattended run stops then. Otherwise the stop message.
export function checkEffectiveMode(opened: Loose, asked: AskedMode, unattended = false): { problem: string | null; unverified: boolean } {
  const approval = reported(opened.approvalPolicy);
  const sandbox = reported(opened.sandbox);
  if (!approval && !sandbox) return { problem: unattended ? 'Codex did not report its approval policy or sandbox, and nobody is watching this run, so it was stopped.' : null, unverified: true };
  const wrong = [
    approval && approval !== asked.approvalPolicy ? `approval policy "${approval}", ERZA asked for "${asked.approvalPolicy}"` : '',
    sandbox && sandbox !== asked.sandbox ? `sandbox "${sandbox}", ERZA asked for "${asked.sandbox}"` : '',
  ].filter(Boolean);
  return { problem: wrong.length ? `Codex is running with ${wrong.join(' and ')}. The turn was stopped.` : null, unverified: false };
}
