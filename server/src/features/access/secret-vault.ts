import type { KeyVault } from '../../shared/vault.ts';
import { PERSONAL_SCOPE } from './local.ts';
import type { Scope } from './types.ts';

// The personal scope keeps bare names, so values sealed before scopes existed still resolve.
const nameOf = (ref: string, scope: Scope): string => (scope.kind === PERSONAL_SCOPE.kind && scope.id === PERSONAL_SCOPE.id ? ref : `${scope.kind}/${scope.id}/${ref}`);

// A secret is sealed under its scope's name, so another scope's ref never reaches it.
export class SecretVault {
  private readonly vault: KeyVault;

  constructor(vault: KeyVault) { this.vault = vault; }

  available(): Promise<boolean> { return this.vault.available(); }
  has(ref: string, scope: Scope): boolean { return this.vault.has(nameOf(ref, scope)); }
  keyId(ref: string, scope: Scope): string | undefined { return this.vault.keyIdOf(nameOf(ref, scope)); }
  put(ref: string, value: string, scope: Scope): Promise<void> { return this.vault.put(nameOf(ref, scope), value); }
  async resolve(ref: string, scope: Scope): Promise<string | null> { return (await this.vault.get(nameOf(ref, scope))) ?? null; }
  remove(ref: string, scope: Scope): void { this.vault.remove(nameOf(ref, scope)); }
}
