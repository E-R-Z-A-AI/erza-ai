import type { FileRef } from '../../../../../../contracts/files.ts';
import type { FileBindings } from '../../engine/port.ts';
import type { NodeContext } from '../../engine/steps.ts';

export const NOT_SHIPPED = 'it reads files from ERZA\'s file store, which an exported runner does not have';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function filesOf(ctx: NodeContext): FileBindings {
  if (!ctx.bindings.files) throw new Error('Files are not available here.');
  return ctx.bindings.files;
}

// A value from state that must be a file reference; the store checks it belongs to this run's scope.
export function fileRefOf(value: unknown, what = 'The step'): FileRef {
  const v = value as Partial<FileRef> | null;
  if (!v || typeof v !== 'object' || typeof v.fileId !== 'string' || !UUID.test(v.fileId) || typeof v.name !== 'string' || typeof v.mime !== 'string' || typeof v.size !== 'number') throw new Error(`${what} needs a file; the value is not a file reference.`);
  return { fileId: v.fileId, name: v.name, mime: v.mime, size: v.size };
}

export function projectOf(ctx: NodeContext, configured?: string): string {
  const id = configured || ctx.run.projectId;
  if (!id) throw new Error('This step needs a project: set "Runs in project" in the workflow settings or name one on the step.');
  return id;
}

export const nameOf = (ctx: NodeContext, name: unknown): string => (typeof name === 'string' ? name : String(ctx.evaluate(name as { lang: string; src: string }) ?? ''));
