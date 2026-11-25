import { z } from 'zod';

export interface FileRef { fileId: string; name: string; mime: string; size: number }
export const FileRefSchema = z.strictObject({ fileId: z.uuid(), name: z.string().min(1).max(255), mime: z.string().max(127), size: z.int().min(0) });
export const isFileRef = (v: unknown): v is FileRef => FileRefSchema.safeParse(v).success;
export type FileKind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'html' | 'md' | 'txt' | 'csv' | 'json' | 'image' | 'audio';
