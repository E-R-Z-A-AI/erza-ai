import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../contracts/workflows.ts';
import { SECRET_REF } from './secret-ref.ts';

const SECRET_OPEN = /\{\{\s*secret\./g;
const sound = (s: string) => (s.match(SECRET_OPEN)?.length ?? 0) === (s.match(SECRET_REF)?.length ?? 0);
const text = (max: number) => z.string().max(max).refine(sound, 'write a secret as {{secret.NAME}}: letters, digits and _, starting with a letter or _');

export const Value = z.union([ExpressionSchema, text(20_000), z.number(), z.boolean(), z.null()]);
export const TextOrExpression = z.union([ExpressionSchema, text(20_000)]);
