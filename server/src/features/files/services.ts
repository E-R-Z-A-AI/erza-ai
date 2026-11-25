import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import type { DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import type { OcrService, Transcriber } from '../models/index.ts';
import { FileAttachments, type AttachmentRequest, type AttachTarget, type ModelPart } from './attachments.ts';
import { FileConverter, type Converter } from './convert.ts';
import { ChildParseHost } from './extract/host.ts';
import { FileExtractor, type ExtractLimits, type Extractor } from './extract/service.ts';
import type { FileStore } from './port.ts';
import { ProjectFileAccess, type ProjectFiles } from './project-files.ts';
import { DiskFileStore } from './store.ts';
import { DocumentIngest, type IngestProject, type IngestRequest, type IngestResult } from './ingest.ts';

// What a workflow step reaches through bindings.files.
export interface WorkflowFiles {
  put: FileStore['put'];
  open: FileStore['open'];
  stat: FileStore['stat'];
  extract: Extractor['extract'];
  convert: Converter['convert'];
  project: ProjectFiles;
  // The parts a model call takes for attached files; the target comes from the step's profile.
  attach(req: Omit<AttachmentRequest, 'target'> & { profileId: string }): Promise<{ parts: ModelPart[]; notes: string[] }>;
  ingest(req: IngestRequest): Promise<IngestResult>;
}

export interface FileServicesDeps { protects: (root: string, file: string) => boolean; config: Config; databases: DatabaseProviders; audit: Audit; projects: { get(id: string): IngestProject | undefined }; documents: { index(p: IngestProject): Promise<unknown> }; ocr: () => OcrService | null; transcriber: () => Transcriber | null; modelTarget: (profileId: string) => AttachTarget }
export interface FileServices { store: DiskFileStore; workflow: WorkflowFiles }

export function createFileServices({ protects, config, databases, audit, projects, documents, ocr, transcriber, modelTarget }: FileServicesDeps): FileServices {
  const store = new DiskFileStore({ databases, dir: config.filesDir, audit, limits: { maxBytes: config.filesMaxBytes, maxTotalBytes: config.filesMaxTotalBytes, maxPerRun: config.filesMaxPerRun, retentionHours: config.filesRetentionHours, sweepMinutes: config.filesSweepMinutes, types: config.filesTypes } });
  const host = new ChildParseHost({ timeoutMs: config.filesParseTimeoutMs, memoryMb: config.filesParseMemoryMb, outputChars: config.filesParseOutputChars });
  const limits: ExtractLimits = { chars: config.filesExtractChars, maxPages: config.filesPdfMaxPages, minPageChars: config.filesPdfMinPageChars, maxInflatedBytes: config.filesMaxInflatedBytes, maxZipEntries: config.filesMaxZipEntries, labelChars: config.filesLabelChars };
  const extractor = new FileExtractor({ store, host, limits, ocr, audit });
  const converter = new FileConverter({ store, extractor, host, limits });
  const project = new ProjectFileAccess({ store, projects, audit, limits: { maxBytes: config.filesMaxBytes, writeDir: config.filesWriteDir, protectedDirs: config.filesProtectedDirs }, protects });
  const attachments = new FileAttachments({ store, extractor, transcriber, ocr, audit, limits: { max: config.filesAttachMax, imageBytes: config.filesAttachImageBytes, textChars: config.filesAttachTextChars, language: config.filesTranscribeLanguage, labelChars: config.filesLabelChars } });
  const ingest = new DocumentIngest({ store, extractor, projects, audit, index: (p) => documents.index(p), limits: { dir: config.filesIngestDir, waitMs: config.filesIngestWaitMs, documentTypes: config.documentsTypes, maxDocumentBytes: config.documentsMaxFileBytes } });
  return {
    store,
    workflow: {
      put: (...a) => store.put(...a), open: (...a) => store.open(...a), stat: (...a) => store.stat(...a),
      extract: (r) => extractor.extract(r), convert: (r) => converter.convert(r), project,
      attach: ({ profileId, ...r }) => attachments.resolve({ ...r, target: modelTarget(profileId) }),
      ingest: (r) => ingest.ingest(r),
    },
  };
}
