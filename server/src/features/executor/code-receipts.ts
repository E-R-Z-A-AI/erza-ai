import fs from 'node:fs';
import path from 'node:path';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { CodeGrants, CodeRunResult } from './code-sandbox.ts';

export interface CodeReceipt {
  at: string;
  runId: string;
  nodeId: string;
  codeHash: string;
  level: number | null;
  exitReason: string;
  grants: CodeGrants;
  usage: CodeRunResult['usage'];
}

export class CodeReceipts {
  private readonly config: Config;
  private readonly audit: Audit;

  constructor(config: Config, audit: Audit) { this.config = config; this.audit = audit; }

  record(ref: { runId: string; nodeId: string; projectId: string | null }, grants: CodeGrants, result: CodeRunResult): CodeReceipt {
    const receipt: CodeReceipt = { at: new Date().toISOString(), runId: ref.runId, nodeId: ref.nodeId, codeHash: result.codeHash, level: result.level, exitReason: result.exitReason, grants, usage: result.usage };
    try {
      fs.mkdirSync(this.config.executorDir, { recursive: true });
      fs.appendFileSync(path.join(this.config.executorDir, 'code-steps.jsonl'), `${JSON.stringify(receipt)}\n`);
    } catch (error) {
      this.audit({ actor: 'app', area: 'executor', action: 'code step receipt not saved', projectId: ref.projectId ?? undefined, detail: (error as Error).message.slice(0, this.config.auditDetailChars), outcome: 'failed' });
    }
    const detail = `${ref.runId}/${ref.nodeId} · ${result.codeHash.slice(0, 12)} · level ${result.level ?? 'none'} · ${result.exitReason} · hosts ${grants.egressHosts.join(',') || 'none'} · ${result.usage.ms}ms`;
    this.audit({ actor: 'agent', area: 'executor', action: `code step ${result.exitReason === 'refused' ? 'refused' : 'ran'}`, projectId: ref.projectId ?? undefined, detail: redactSecrets(detail).text.slice(0, this.config.auditDetailChars), outcome: result.exitReason === 'ok' ? 'ran' : result.exitReason === 'refused' ? 'refused' : 'failed' });
    return receipt;
  }
}
