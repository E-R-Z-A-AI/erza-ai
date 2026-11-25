import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import type { DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';
import { ExportStore } from '../export/index.ts';
import { manifestOf, workflowCel, type WorkflowStore } from '../workflows/index.ts';
import { registryDeps } from './convert/registry.ts';
import { ExternalImports } from './service.ts';

interface Deps { config: Config; databases: DatabaseProviders; workflows: WorkflowStore; audit: Audit; scope: Scope; actions: (service: string) => readonly string[] | null }

// An import always lands as a draft: never published, never switched on, never run.
export function externalImportOf({ config, databases, workflows, audit, scope, actions }: Deps): ExternalImports {
  const lang = workflowCel(config);
  const receipts = new ExportStore(databases);
  return new ExternalImports({
    convert: {
      ...registryDeps, actions, nodes: config.externalImportNodes,
      compile: (src) => { const r = lang.compile(src); return r.ok ? { ok: true } : { ok: false, error: r.error }; },
      limits: { exprChars: config.externalImportExprChars, exprDepth: config.externalImportExprDepth, codeLevel: config.externalImportCodeLevel, reportNotes: config.externalImportReportNotes, notes: config.workflowNotesMax, noteChars: config.workflowNoteChars },
    },
    ms: config.externalImportMs,
    clock: () => performance.now(),
    validate: (definition) => workflows.validate(definition),
    manifest: (definition) => manifestOf(definition, {}, { maxEntries: config.workflowManifestMaxEntries, depth: config.workflowManifestDepth }),
    create: async (name, definition, layout) => {
      const made = await workflows.createFrom(name.slice(0, config.workflowNameChars), scope, scope.id, definition, layout);
      return { ...made, workflow: await workflows.setActive(made.workflow.id, false) };
    },
    receipts,
    drop: (created) => workflows.drop(created),
    audit,
  });
}
