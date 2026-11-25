import os from 'node:os';
import { HttpError } from '../../shared/http.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import fs from 'node:fs';
import type { DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import { PERSONAL_SCOPE, type SecretVault } from '../access/index.ts';
import type { AgentProfiles } from '../agents/index.ts';
import type { PersonaStore } from '../personas/index.ts';
import type { WorkflowStore } from '../workflows/index.ts';
import type { ChatPrepareDeps } from './chat/prepare.ts';
import type { ClosureSource } from './closure.ts';
import { Importer } from './importer.ts';
import { profileEntry } from './profile-entry.ts';
import { ExportService } from './service.ts';
import { vaultSigner } from './sign/signer.ts';
import { ExportStore } from './store.ts';

interface Deps { config: Config; databases: DatabaseProviders; workflows: WorkflowStore; personas: PersonaStore; agents: AgentProfiles; audit: Audit; vault: SecretVault; documents: ChatPrepareDeps['documents'] }

// A persona's instructions file is a path on this machine, so only the instructions typed into it travel.
export function workflowExportOf({ config, databases, workflows, personas, agents, audit, vault, documents }: Deps): { service: ExportService; importer: Importer } {
  const store = new ExportStore(databases);
  const source: ClosureSource = {
    get(kind, id) {
      if (kind === 'persona') { const p = personas.get(id); return p ? { content: { name: p.name, instructions: p.instructions, profileId: p.profileId, denies: p.denies } } : null; }
      if (kind === 'profile') { const p = agents.resolve(id); return p ? { content: profileEntry(p) } : null; }
      return null;
    },
  };
  const limits = {
    ragPrompt: config.workflowRagPrompt, ragNotFound: config.workflowRagNotFoundText, ragTopK: config.workflowRagTopK, ragMinScore: config.workflowRagMinScore, ragSnippetChars: config.workflowRagSnippetChars,
    ragQueryChars: config.workflowRagQueryChars, ragContextTurns: config.workflowRagContextTurns, searchLimit: config.workflowSearchLimit, chatHistoryMax: config.workflowChatHistoryMax, chatReplyTimeoutMs: config.workflowChatReplyTimeoutMs,
    foreachMax: config.workflowForeachMax, routerContextChars: config.workflowRouterContextChars,
    guard: { regexChars: config.workflowGuardRegexChars, textChars: config.workflowGuardTextChars, threshold: config.workflowGuardThreshold, checkPrompt: config.workflowGuardCheckPrompt, retryPrompt: config.workflowGuardRetryPrompt },
  };
  const service = new ExportService({
    dir: config.workflowExportDir, store, source, audit,
    signer: vaultSigner(vault, config.deliverySigningKeyName, PERSONAL_SCOPE, (keyId) => audit({ actor: 'person', area: 'workflows', action: 'delivery.key-created', detail: `signing key ${keyId}`, outcome: 'ok' })),
    nodeImage: config.deliveryNodeImage,
    chat: {
      documents, evalEnv: () => process.env, evalTimeoutMs: config.deliveryEvalTimeoutMs, minScore: config.deliveryPackMinScore, abuseFile: config.deliveryAbuseCasesFile, widgetMaxBytes: config.deliveryWidgetMaxBytes, embedModelId: config.documentsEmbedModel, minSimilarity: config.deliveryPackMinSimilarity,
      gates: { minCases: config.deliveryEvalMinCases, minHitRate: config.deliveryRetrievalMinHitRate },
      pack: { maxDocuments: config.deliveryPackMaxDocuments, maxChunks: config.deliveryPackMaxChunks, maxBytes: config.deliveryPackMaxBytes, maxChars: config.documentsChunkChars, ngram: config.deliveryPackNgram, k1: config.deliveryPackBm25K1, b: config.deliveryPackBm25B },
      limits,
    },
    limits,
    licenseText: config.deliveryLicenseFile ? fs.readFileSync(config.deliveryLicenseFile, 'utf8') : null,
    version: async (workflowId, versionId) => {
      const { workflow } = await workflows.get(workflowId);
      const id = versionId ?? workflow.publishedVersionId;
      if (!id) throw new HttpError('This workflow has no published version to export.', 409);
      return workflows.version(workflowId, id);
    },
    isPublished: async (workflowId, versionId) => (await workflows.get(workflowId)).workflow.publishedVersionId === versionId,
    private: (v) => [v.workflowId, v.id, v.publishedBy, `${PERSONAL_SCOPE.kind}:${PERSONAL_SCOPE.id}`, os.homedir(), config.dataDir],
  });
  const importer = new Importer({
    store, fileBytes: config.workflowExportFileBytes, zip: { files: config.workflowImportZipFiles, unpackedBytes: config.workflowImportUnpackedBytes },
    adopt: (name, definition) => workflows.adopt(name, PERSONAL_SCOPE, PERSONAL_SCOPE.id, definition),
    drop: (created) => workflows.drop(created),
  });
  return { service, importer };
}
