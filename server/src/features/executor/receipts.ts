import fs from 'node:fs';
import path from 'node:path';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { ActionRequest, ExecutorReceipt } from './contract.ts';

const SESSION_ID = /^[0-9a-f-]{8,64}$/i;

function target(req: ActionRequest): string {
  return req.kind === 'command' ? req.command : req.path;
}

export class ExecutorReceipts {
  private readonly config: Config;
  private readonly audit: Audit;

  constructor(config: Config, audit: Audit) {
    this.config = config;
    this.audit = audit;
  }

  requested(req: ActionRequest): void {
    this.audit({ actor: 'agent', area: 'executor', action: `executor ${req.kind} requested`, projectId: req.projectId, sessionId: req.sessionId, detail: `${req.actionId} · ${redactSecrets(target(req)).text}`.slice(0, this.config.auditDetailChars), outcome: 'requested' });
  }

  // Redacted before it is kept: the file outlives the session.
  record(req: ActionRequest, receipt: ExecutorReceipt): ExecutorReceipt {
    const kept = { ...receipt, stdout: redactSecrets(receipt.stdout).text, stderr: redactSecrets(receipt.stderr).text };
    try {
      if (!SESSION_ID.test(req.sessionId)) throw new Error('unexpected session id');
      fs.mkdirSync(this.config.executorDir, { recursive: true });
      fs.appendFileSync(path.join(this.config.executorDir, `${req.sessionId}.jsonl`), `${JSON.stringify(kept)}\n`);
    } catch (error) {
      this.audit({ actor: 'app', area: 'executor', action: 'executor receipt not saved', projectId: req.projectId, sessionId: req.sessionId, detail: `${req.actionId} · ${(error as Error).message}`.slice(0, this.config.auditDetailChars), outcome: 'failed' });
    }
    const ran = kept.decision === 'allow-in-sandbox';
    this.audit({ actor: 'agent', area: 'executor', action: `executor ${req.kind} ${ran ? 'ran' : kept.decision === 'deny' ? 'refused' : 'held'}`, projectId: req.projectId, sessionId: req.sessionId, detail: `${req.actionId} · ${ran ? `exit ${kept.exitCode ?? 'none'}, ${kept.filesChangedTotal} files changed` : kept.reasons.join('; ')}`.slice(0, this.config.auditDetailChars), outcome: ran ? (kept.exitCode === 0 ? 'ran' : 'failed') : kept.decision });
    return kept;
  }
}

export function summarize(r: ExecutorReceipt, chars: number, fileCount: number): string {
  const clip = (text: string) => (text.length > chars ? `${text.slice(0, chars)}\n[Cut at ERZA's output limit.]` : text);
  if (r.decision !== 'allow-in-sandbox') return `ERZA did not run this (${r.decision}): ${r.reasons.join('; ')} [${r.actionId}]`;
  const files = r.filesChangedTotal ? `Changed ${r.filesChangedTotal} files: ${r.filesChanged.slice(0, fileCount).map((f) => f.path).join(', ')}${r.filesChangedTotal > fileCount ? ', ...' : ''}.` : 'No file changed.';
  return [`Exit code ${r.exitCode ?? 'none'}. ${files} [${r.actionId}]`, r.stdout && `stdout:\n${clip(r.stdout)}`, r.stderr && `stderr:\n${clip(r.stderr)}`].filter(Boolean).join('\n');
}
