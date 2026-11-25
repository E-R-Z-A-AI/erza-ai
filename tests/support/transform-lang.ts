import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { jsonataLanguage } from '../../server/src/features/workflows/expression/jsonata/language.ts';
import { createTransformPool, type PoolConfig } from '../../server/src/features/workflows/expression/jsonata/pool.ts';
import type { ExpressionLanguage, TransformLimits } from '../../server/src/features/workflows/expression/port.ts';

export const TRANSFORM_LIMITS: TransformLimits = { chars: 4_000, ms: 1_000, killMs: 2_500, stack: 100, sequence: 10_000, inputBytes: 200_000, outputBytes: 200_000 };

// CEL plus a JSONata pool with test limits; close() stops its processes.
export function transformLang(limits: Partial<TransformLimits> = {}, pool: Partial<PoolConfig> = {}): ExpressionLanguage & { close(): Promise<void> } {
  const p = createTransformPool({ processes: 1, memoryMb: 64, queue: 5, ...pool });
  const transform = jsonataLanguage({ ...TRANSFORM_LIMITS, ...limits }, p, 50);
  return { ...celLanguage(2_000), transform, close: () => p.close() };
}
