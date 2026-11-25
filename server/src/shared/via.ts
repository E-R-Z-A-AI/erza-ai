import type { Context } from 'hono';
import { VIA_HEADER, VIA_PERMISSIONS_SCREEN } from '../../../contracts/api.ts';

// Only labels the audit row with the screen a change came from; it grants nothing.
export const viaSuffix = (c: Context): string => (c.req.header(VIA_HEADER) === VIA_PERMISSIONS_SCREEN ? ` · via: ${VIA_PERMISSIONS_SCREEN}` : '');
