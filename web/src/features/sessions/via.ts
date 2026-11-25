import { VIA_HEADER, VIA_PERMISSIONS_SCREEN } from '../../../../contracts/api.ts';

export const viaHeaders = (via: boolean | undefined): Record<string, string> | undefined => (via ? { [VIA_HEADER]: VIA_PERMISSIONS_SCREEN } : undefined);
