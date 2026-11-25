import { isLocal } from '../../shared/place.ts';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import type { KeyVault } from '../../shared/vault.ts';

export const SIGN_IN_CALLBACK = '/oauth/mcp/callback';
const PLAIN = 'mcp-oauth.json';

// at: when the tokens were saved, so their age can be told from expires_in.
interface Saved { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; at?: number }
interface Pending { id: string; url: string; verifier: string; until: number }
export interface PresetClient { clientId: string; clientSecret?: string }

// Signs a remote MCP connection in with OAuth (discovery, client registration, PKCE) and keeps its tokens: encrypted for the
// Windows user where DPAPI exists, otherwise in an owner-only file like the connections' header values.
// The callback is a top-level browser visit, outside /api; the single-use state and the verifier held here are what protect it.
export class McpSignIn {
  private readonly config: Config;
  private readonly store: Store;
  private readonly vault: KeyVault;
  private readonly fetchFn: typeof fetch;
  private readonly pending = new Map<string, Pending>();

  constructor(config: Config, store: Store, vault: KeyVault, fetchFn: typeof fetch) {
    this.config = config;
    this.store = store;
    this.vault = vault;
    this.fetchFn = fetchFn;
  }

  // A loopback server the owner configured is reached directly, as the workflow MCP step does.
  private fetchOf(url: string): typeof fetch { return isLocal(url) ? fetch : this.fetchFn; }

  get redirectUrl(): string { return `http://${this.config.host}:${this.config.port}${SIGN_IN_CALLBACK}`; }

  signedIn(id: string): boolean {
    return this.vault.has(key(id)) || Boolean(this.readPlain()[key(id)]);
  }

  // The address to open in the browser, or null when an existing sign-in was renewed without one.
  async start(id: string, url: string, preset?: PresetClient): Promise<string | null> {
    const saved = await this.load(id);
    if (preset?.clientId) saved.client = { client_id: preset.clientId, ...(preset.clientSecret ? { client_secret: preset.clientSecret } : {}) };
    const flow: { verifier: string; to: URL | null } = { verifier: '', to: null };
    const state = randomBytes(24).toString('base64url');
    const result = await auth(this.provider(id, saved, flow, state), { serverUrl: url, fetchFn: this.fetchOf(url) });
    if (result === 'AUTHORIZED') return null;
    if (!flow.to) throw new HttpError('The server asked for a sign-in but gave no address to sign in at.', 502);
    this.sweep();
    this.pending.set(state, { id, url, verifier: flow.verifier, until: Date.now() + this.config.mcpSignInMs });
    return flow.to.toString();
  }

  // Returns the connection id the code belonged to.
  async finish(state: string, code: string): Promise<string> {
    this.sweep();
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (!p) throw new HttpError('This sign-in link has expired or was already used. Start the sign-in again from ERZA.', 400);
    const saved = await this.load(p.id);
    await auth(this.provider(p.id, saved, { verifier: p.verifier, to: null }), { serverUrl: p.url, authorizationCode: code, fetchFn: this.fetchOf(p.url) });
    return p.id;
  }

  // The Authorization header for a signed-in connection, renewed first when it is close to expiring; empty when not signed in
  // or when renewing failed, so the server answers that it needs a sign-in again.
  async headers(id: string, url: string): Promise<Record<string, string>> {
    if (!this.signedIn(id)) return {};
    const saved = await this.load(id);
    if (!saved.tokens) return {};
    if (expiring(saved, this.config.mcpTokenRefreshMs) && saved.tokens.refresh_token) {
      const flow = { verifier: '', to: null as URL | null };
      try {
        const result = await auth(this.provider(id, saved, flow), { serverUrl: url, fetchFn: this.fetchOf(url) });
        if (result !== 'AUTHORIZED') return {};
      } catch { return {}; }
    } else if (expiring(saved, 0)) return {};
    return { Authorization: `Bearer ${saved.tokens.access_token}` };
  }

  async signOut(id: string): Promise<void> {
    this.vault.remove(key(id));
    const { [key(id)]: _gone, ...rest } = this.readPlain();
    this.writePlain(rest);
  }

  private provider(id: string, saved: Saved, flow: { verifier: string; to: URL | null }, state?: string): OAuthClientProvider {
    const metadata: OAuthClientMetadata = {
      client_name: this.config.mcpSignInClientName, redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
    };
    return {
      redirectUrl: this.redirectUrl,
      clientMetadata: metadata,
      ...(state ? { state: () => state } : {}),
      clientInformation: () => saved.client,
      saveClientInformation: async (client) => { saved.client = client; await this.put(clientKey(id), JSON.stringify(client)); },
      tokens: () => saved.tokens,
      saveTokens: async (tokens) => { saved.tokens = tokens; saved.at = Date.now(); await this.put(key(id), JSON.stringify({ tokens, at: saved.at })); },
      redirectToAuthorization: (to) => { flow.to = to; },
      saveCodeVerifier: (v) => { flow.verifier = v; },
      codeVerifier: () => flow.verifier,
    };
  }

  // The client registration and the tokens are kept apart, so a registration alone never reads as signed in.
  private async load(id: string): Promise<Saved> {
    const client = await this.read(clientKey(id)) as OAuthClientInformationMixed | undefined;
    const held = await this.read(key(id)) as { tokens?: OAuthTokens; at?: number } | undefined;
    return { ...(client ? { client } : {}), ...(held?.tokens ? { tokens: held.tokens, at: held.at } : {}) };
  }

  private async read(name: string): Promise<unknown> {
    const text = (await this.vault.available()) ? await this.vault.get(name) : this.readPlain()[name];
    if (!text) return undefined;
    try { return JSON.parse(text); } catch { return undefined; }
  }

  private async put(name: string, text: string): Promise<void> {
    if (await this.vault.available()) await this.vault.put(name, text);
    else this.writePlain({ ...this.readPlain(), [name]: text });
  }

  private sweep(): void {
    const now = Date.now();
    for (const [s, p] of this.pending) if (p.until <= now) this.pending.delete(s);
  }

  private readPlain(): Record<string, string> {
    return this.store.readJsonOrAside<Record<string, string>>(PLAIN, {}, isRecord);
  }

  private writePlain(value: Record<string, string>): void {
    this.store.writeJson(PLAIN, value);
    try { fs.chmodSync(path.join(this.store.dir, PLAIN), 0o600); } catch { /* best effort */ }
  }
}

const key = (id: string) => `mcp-oauth:${id}`;
const clientKey = (id: string) => `mcp-oauth-client:${id}`;

function expiring(saved: Saved, marginMs: number): boolean {
  const life = saved.tokens?.expires_in;
  return typeof life === 'number' && saved.at !== undefined && saved.at + life * 1000 - marginMs <= Date.now();
}
