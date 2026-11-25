import type { ExternalConversion, ExternalSaveResponse } from '../../../../contracts/external-import.ts';
import type { PermissionManifest } from '../../../../contracts/permissions.ts';
import type { CanvasLayout, ValidationIssue, WorkflowDefinition, WorkflowDraft, WorkflowSummary } from '../../../../contracts/workflows.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError } from '../../shared/http.ts';
import { manifestHash, needsOf } from '../workflows/index.ts';
import type { ConvertDeps, Converted } from './convert/convert.ts';
import { convertFile } from './convert/registry.ts';
import { ImportRefusal, type RefusalReason } from './source/schema.ts';

type Created = { kind: 'workflow' | 'workflow-draft'; id: string };

export interface ExternalImportDeps {
  convert: Omit<ConvertDeps, 'late'> & { nodes: number };
  ms: number;
  clock: () => number;
  validate: (definition: WorkflowDefinition) => ValidationIssue[];
  // What the draft would reach; a throw or a timeout means unknown, and saving refuses.
  manifest: (definition: WorkflowDefinition) => Promise<PermissionManifest>;
  create: (name: string, definition: WorkflowDefinition, layout: CanvasLayout) => Promise<{ workflow: WorkflowSummary; draft: WorkflowDraft }>;
  receipts: { receipt(created: Created[]): Promise<{ importId: string }>; receiptOf(id: string): Promise<{ created: { kind: string; id: string }[] } | null>; forget(id: string): Promise<void> };
  drop: (created: { kind: string; id: string }[]) => Promise<void>;
  audit: Audit;
}

const within = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })]).finally(() => clearTimeout(timer));
};

// Converts a file from another automation tool, shows what it would be, and saves it as a draft only against the manifest the person saw.
export class ExternalImports {
  private readonly d: ExternalImportDeps;
  constructor(deps: ExternalImportDeps) { this.d = deps; }

  // Audit rows hold reason codes, ids and counts only: never a name, an expression or code from the file.
  refused(reason: RefusalReason, findings = 0): void {
    this.d.audit({ actor: 'person', area: 'workflows', action: 'workflow import refused', detail: `reason ${reason}, findings ${findings}`, outcome: 'refused' });
  }

  private async convert(raw: unknown, name: string | undefined): Promise<{ converted: Converted; conversion: ExternalConversion; nodes: number }> {
    const end = this.d.clock() + this.d.ms;
    let converted: Converted;
    try { converted = convertFile(raw, name, { ...this.d.convert, late: () => this.d.clock() > end }); } catch (e) {
      if (e instanceof ImportRefusal) this.refused(e.reason);
      throw e;
    }
    const { definition, report } = converted;
    let manifest: PermissionManifest | null = null;
    try { manifest = await within(this.d.manifest(definition), this.d.ms); } catch { manifest = null; }
    const conversion: ExternalConversion = { ...report, needs: needsOf(definition), issues: this.d.validate(definition), manifest, manifestHash: manifest ? manifestHash(manifest) : null };
    return { converted, conversion, nodes: definition.nodes.length };
  }

  async preview(raw: unknown, name: string | undefined, bytes: number): Promise<ExternalConversion> {
    const { conversion, nodes } = await this.convert(raw, name);
    const c = conversion.counts;
    this.d.audit({ actor: 'person', area: 'workflows', action: 'workflow import previewed', detail: `converted ${c.converted}, changed ${c.changed}, placeholder ${c.placeholder}, dropped ${c.dropped}, steps ${nodes}, bytes ${bytes}`, outcome: 'ok' });
    return conversion;
  }

  async save(raw: unknown, name: string | undefined, shownHash: unknown): Promise<ExternalSaveResponse> {
    if (typeof shownHash !== 'string' || !shownHash) throw new HttpError('manifestHash: the hash of the manifest the preview showed you.');
    const { converted, conversion } = await this.convert(raw, name);
    if (!conversion.manifestHash) { this.refused('no-manifest'); throw new ImportRefusal('no-manifest', 'What this draft would reach could not be listed, so it was not saved. Try again; nothing was created.', 503); }
    if (conversion.manifestHash !== shownHash) { this.refused('manifest-changed'); throw new ImportRefusal('manifest-changed', 'What this draft would reach is not what the preview showed you. Preview it again before saving; nothing was created.', 409); }
    const made = await this.d.create(conversion.name, converted.definition, converted.layout);
    const { importId } = await this.d.receipts.receipt([{ kind: 'workflow', id: made.workflow.id }, { kind: 'workflow-draft', id: made.workflow.id }]);
    const c = conversion.counts;
    this.d.audit({ actor: 'person', area: 'workflows', action: 'workflow imported', detail: `workflow ${made.workflow.id}, import ${importId}, converted ${c.converted}, changed ${c.changed}, placeholder ${c.placeholder}, dropped ${c.dropped}, manifest ${conversion.manifestHash.slice(0, 12)}`, outcome: 'ok' });
    return { ...made, issues: conversion.issues, conversion, importId };
  }

  async remove(importId: string): Promise<void> {
    const receipt = await this.d.receipts.receiptOf(importId);
    if (!receipt) throw new HttpError('No such import.', 404);
    await this.d.drop(receipt.created);
    await this.d.receipts.forget(importId);
    this.d.audit({ actor: 'person', area: 'workflows', action: 'workflow import removed', detail: `import ${importId}`, outcome: 'ok' });
  }
}
