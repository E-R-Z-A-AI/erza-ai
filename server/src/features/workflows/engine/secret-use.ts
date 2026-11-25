import type { Field } from './port.ts';
import { SECRET_REF } from '../nodes/tool/secret-ref.ts';

export type SecretLookup = (name: string) => Promise<string | null>;

// Secrets one step call resolved: what was read, and the means to keep every copy of it out of anything the step reports.
export class SecretUse {
  private readonly lookup: SecretLookup;
  private readonly held = new Map<string, string>();

  constructor(lookup: SecretLookup) { this.lookup = lookup; }

  async literal(text: string): Promise<string> {
    const names = [...new Set([...text.matchAll(SECRET_REF)].map((m) => m[1]))];
    for (const name of names) {
      if (this.held.has(name)) continue;
      const value = await this.lookup(name);
      if (!value) throw new Error(`The secret ${name} is not in the vault.`);
      this.held.set(name, value);
    }
    return text.replace(SECRET_REF, (_, name: string) => this.held.get(name)!);
  }

  async field(f: Field): Promise<unknown> { return 'literal' in f ? this.literal(f.literal) : f.value; }

  hide(text: string): string {
    let out = text;
    for (const [name, value] of this.held) {
      for (const form of new Set([value, encodeURIComponent(value), Buffer.from(value).toString('base64')])) out = out.split(form).join(`[secret ${name}]`);
    }
    return out;
  }

  hideDeep<T>(value: T): T {
    if (typeof value === 'string') return this.hide(value) as T;
    if (Array.isArray(value)) return value.map((v) => this.hideDeep(v)) as T;
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.hideDeep(v)])) as T;
    return value;
  }
}
