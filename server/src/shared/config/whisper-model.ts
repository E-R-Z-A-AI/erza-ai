import fs from 'node:fs';
import path from 'node:path';

export const WHISPER_SERVICE = 'whisper';
const MODEL_FILE = /^ggml-[A-Za-z0-9._-]+\.bin$/;

const modelAt = (args: string[]): number => {
  const at = args.findIndex((a) => a === '-m' || a === '--model');
  return at >= 0 && at + 1 < args.length ? at + 1 : -1;
};

export const modelPathOf = (args: string[]): string | null => args[modelAt(args)] ?? null;

export function modelFilesBeside(args: string[]): string[] {
  const model = modelPathOf(args);
  if (!model) return [];
  try { return fs.readdirSync(path.dirname(model)).filter((f) => MODEL_FILE.test(f) && !f.includes('..')).sort(); } catch { return []; }
}

// A chosen name must be a plain ggml-*.bin file name that exists in the folder of the model the arguments name.
export function withChosenModel(args: string[], name: string): string[] {
  const at = modelAt(args);
  if (at < 0) throw new Error('ACC_VOICE_WHISPER_MODEL needs ACC_SERVICE_WHISPER_ARGS to name a model with -m.');
  if (!modelFilesBeside(args).includes(name)) throw new Error(`ACC_VOICE_WHISPER_MODEL '${name}' is not a ggml-*.bin file beside the whisper model.`);
  const next = [...args];
  next[at] = path.join(path.dirname(args[at]), name);
  return next;
}
