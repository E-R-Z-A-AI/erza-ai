import { createHash, createPublicKey } from 'node:crypto';

export const keyIdOf = (publicKeyBase64: string): string => createHash('sha256').update(Buffer.from(publicKeyBase64, 'base64')).digest('hex').slice(0, 16);
export const publicKeyOf = (base64: string) => createPublicKey({ key: Buffer.from(base64, 'base64'), format: 'der', type: 'spki' });
