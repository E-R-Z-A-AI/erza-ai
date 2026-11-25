import type { Api } from './api.ts';

export interface Options {
  json?: boolean; help?: boolean; wait?: boolean;
  project?: string; home?: string; kind?: string; provider?: string; mode?: string; prompt?: string; 'prompt-file'?: string;
  out?: string; full?: boolean; force?: boolean; 'no-launch'?: boolean; device?: boolean;
}

export interface Ctx {
  api: Api;
  opts: Options;
  args: string[];
  emit: (data: unknown, text: string) => void;
}

export type Command = (ctx: Ctx) => Promise<number>;

export class UsageError extends Error {}

export function need(ctx: Ctx, index: number, what: string): string {
  const value = ctx.args[index];
  if (!value) throw new UsageError(`Missing ${what}.`);
  return value;
}
