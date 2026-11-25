import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import type { Scope, SecretVault } from '../../access/index.ts';
import { keyIdOf } from '../../workflows/index.ts';

export interface Signer { keyId: string; publicKey: string; sign(bytes: Buffer): string }
export interface SignerSource { get(): Promise<Signer>; peek(): Promise<Signer | null> }

export const signerOf = (privatePem: string): Signer => {
  const key = createPrivateKey(privatePem);
  const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64');
  return { keyId: keyIdOf(publicKey), publicKey, sign: (bytes) => sign(null, bytes, key).toString('base64') };
};

export const fixedSigner = (privatePem: string): SignerSource => { const s = signerOf(privatePem); return { get: async () => s, peek: async () => s }; };
export const generatePrivatePem = (): string => generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

// The private key stays in its vault entry; the first signed export creates it.
export function vaultSigner(vault: SecretVault, name: string, scope: Scope, created: (keyId: string) => void): SignerSource {
  return {
    async peek() { const pem = await vault.resolve(name, scope); return pem ? signerOf(pem) : null; },
    async get() {
      const existing = await this.peek();
      if (existing) return existing;
      const pem = generatePrivatePem();
      await vault.put(name, pem, scope);
      const made = signerOf(pem);
      created(made.keyId);
      return made;
    },
  };
}
