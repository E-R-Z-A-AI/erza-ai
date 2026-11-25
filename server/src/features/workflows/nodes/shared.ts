import { z } from 'zod';
import { ExpressionSchema } from '../../../../../contracts/workflows.ts';
import type { NodeSpec } from '../registry.ts';

export const defineSpec = <C>(s: NodeSpec<C>): NodeSpec<unknown> => s as NodeSpec<unknown>;
export const stateKey = z.string().regex(/^[a-z][\w]{0,63}$/, 'a state key: lowercase letter first');
export const portName = z.string().regex(/^[a-z][\w-]{0,31}$/).refine((p) => p !== 'default', 'default is the router\'s own fallback port');
export const through = { in: ['in'], out: ['next'] };
export const trigger = { in: [], out: ['next'] };
export const words = z.union([z.string().min(1), ExpressionSchema]);
export const longWords = z.union([z.string().min(1).max(20_000), ExpressionSchema]);
export const hitLimit = z.int().min(1).max(50).optional();
