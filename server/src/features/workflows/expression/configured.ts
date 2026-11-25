import type { Config } from '../../../shared/config.ts';
import { celLanguage } from './cel.ts';
import { celLibrary } from './cel-functions.ts';
import { jsonataLanguage } from './jsonata/language.ts';
import { createTransformPool, type TransformPool } from './jsonata/pool.ts';
import type { ExpressionLanguage } from './port.ts';

// One pool of JSONata processes per server; it starts a process only when a transform first runs.
let pool: TransformPool | null = null;

export function workflowCel(config: Config): ExpressionLanguage {
  pool ??= createTransformPool({ processes: config.workflowTransformProcesses, memoryMb: config.workflowTransformMemoryMb, queue: config.workflowTransformQueue });
  const cel = celLanguage(config.workflowExpressionChars, celLibrary({
    valueChars: config.workflowExpressionValueChars, listItems: config.workflowExpressionListItems, regexChars: config.workflowExpressionRegexChars,
    regexStates: config.workflowExpressionRegexStates, jsonDepth: config.workflowExpressionJsonDepth,
  }));
  const limits = { chars: config.workflowTransformChars, ms: config.workflowTransformMs, killMs: Math.max(config.workflowTransformKillMs, config.workflowTransformMs + 1), stack: config.workflowTransformStack, sequence: config.workflowTransformSequence, inputBytes: config.workflowTransformInputBytes, outputBytes: config.workflowTransformOutputBytes };
  return { ...cel, transform: jsonataLanguage(limits, pool, config.workflowTransformCache) };
}

export async function closeTransforms(): Promise<void> { await pool?.close(); pool = null; }
