import { FileArchive, FileCode2, FileImage, FileSpreadsheet, FileText, File as FileIcon, type LucideIcon } from 'lucide-react';

export type FileKindId = 'document' | 'code' | 'data' | 'media' | 'binary' | 'other';
export interface FileKind { id: FileKindId; label: string; icon: LucideIcon }

export const FILE_KINDS: Record<FileKindId, FileKind> = {
  document: { id: 'document', label: 'Documents', icon: FileText },
  code: { id: 'code', label: 'Code', icon: FileCode2 },
  data: { id: 'data', label: 'Data and settings', icon: FileSpreadsheet },
  media: { id: 'media', label: 'Images and media', icon: FileImage },
  binary: { id: 'binary', label: 'Builds and archives', icon: FileArchive },
  other: { id: 'other', label: 'Other files', icon: FileIcon },
};

const BY_TYPE: Record<string, FileKindId> = Object.fromEntries(Object.entries({
  document: 'md markdown txt rst pdf docx doc odt rtf pptx ppt key pages',
  code: 'ts tsx js jsx mjs cjs py cs go rs java kt rb php ps1 psm1 psd1 sh bash bat cmd css scss less html htm vue svelte sql csproj sln slnx props targets swift c h cpp hpp',
  data: 'json jsonl yaml yml toml csv tsv xml xlsx xls ods ini config conf cfg env example log lock service',
  media: 'png jpg jpeg gif webp svg ico bmp tif tiff heic mp3 wav m4a ogg flac mp4 mov webm mkv avi',
  binary: 'dll exe pdb so dylib bin obj o a lib zip gz tgz tar 7z rar nupkg jar war whl tsbuildinfo cache',
}).flatMap(([kind, types]) => types.split(' ').map((t) => [t, kind as FileKindId])));

export const kindOf = (type: string): FileKind => FILE_KINDS[BY_TYPE[type.toLowerCase()] ?? 'other'];
