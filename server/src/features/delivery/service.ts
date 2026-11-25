import { randomUUID } from 'node:crypto';
import { DEPLOYMENT_MODES, type DeliveryDeployment, type DeliveryFeedback, type DeliveryOverview, type DeploymentDetail, type DeploymentMode, type UsageDay } from '../../../../contracts/delivery.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError } from '../../shared/http.ts';
import { importFeedback, type FeedbackLimits } from './feedback-import.ts';
import type { DeliveryStore, StoredDeployment } from './store.ts';
import { costOf, pullUsage, type PullLimits } from './usage-pull.ts';

export interface TokenVault { put(ref: string, value: string): Promise<void>; resolve(ref: string): Promise<string | null>; remove(ref: string): void }
export interface DeliveryDeps {
  store: DeliveryStore;
  vault: TokenVault;
  audit: Audit;
  fetch: typeof fetch;
  priceOf: (model: string) => { inPerM: number; outPerM: number } | null;
  // Hosts ERZA may reach over plain http, as ACC_EGRESS_PRIVATE_HOSTS lists them; anything else needs https.
  plainHttpHosts: string[];
  pull: PullLimits;
  feedback: FeedbackLimits;
  nameChars: number;
}
export type NewDeployment = Partial<Record<'clientId' | 'workflowId' | 'audience' | 'url' | 'mode' | 'usageToken', unknown>>;

const AUDIENCE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const TOKEN_CHARS = 512;
const tokenRefOf = (id: string) => `delivery-usage-${id}`;
const bad = (message: string) => new HttpError(message, 400);
const shown = ({ usageTokenRef: _, ...d }: StoredDeployment): DeliveryDeployment => d;

export class DeliveryService {
  private readonly d: DeliveryDeps;
  constructor(deps: DeliveryDeps) { this.d = deps; }

  async overview(): Promise<DeliveryOverview> {
    return { clients: await this.d.store.clients(), deployments: (await this.d.store.deployments()).map(shown) };
  }

  async addClient(name: unknown) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > this.d.nameChars) throw bad(`name: the client's name, at most ${this.d.nameChars} characters.`);
    const client = { id: randomUUID(), name: name.trim(), createdAt: new Date().toISOString() };
    await this.d.store.addClient(client);
    return client;
  }

  async removeClient(id: string): Promise<void> {
    if ((await this.d.store.deployments()).some((d) => d.clientId === id)) throw new HttpError('Remove this client\'s deployments first.', 409);
    await this.d.store.removeClient(id);
  }

  private url(raw: unknown): string {
    let url: URL;
    try { url = new URL(String(raw)); } catch { throw bad('url: the address the deployment answers on, like https://chat.example.com.'); }
    if (url.username || url.password || url.search || url.hash) throw bad('url: an address without a user, query or fragment.');
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && this.d.plainHttpHosts.includes(url.hostname.toLowerCase()))) throw bad('url: use https; plain http is only for a host listed in ACC_EGRESS_PRIVATE_HOSTS.');
    return url.origin;
  }

  async addDeployment(n: NewDeployment): Promise<DeliveryDeployment> {
    const clients = await this.d.store.clients();
    if (typeof n.clientId !== 'string' || !clients.some((c) => c.id === n.clientId)) throw bad('clientId: a client added first.');
    if (typeof n.audience !== 'string' || !AUDIENCE.test(n.audience)) throw bad('audience: the deployment name the bundle was exported for.');
    if (!DEPLOYMENT_MODES.includes(n.mode as DeploymentMode)) throw bad(`mode: one of ${DEPLOYMENT_MODES.join(', ')}.`);
    if (n.workflowId !== undefined && n.workflowId !== null && typeof n.workflowId !== 'string') throw bad('workflowId: the workflow delivered, or leave it out.');
    const id = randomUUID();
    const deployment: StoredDeployment = { id, clientId: n.clientId, workflowId: (n.workflowId as string | undefined) ?? null, audience: n.audience, url: this.url(n.url), mode: n.mode as DeploymentMode, usageTokenRef: null, hasUsageToken: false, createdAt: new Date().toISOString() };
    await this.d.store.addDeployment(deployment);
    if (n.usageToken !== undefined && n.usageToken !== '') await this.setUsageToken(id, n.usageToken);
    return shown((await this.d.store.deployment(id))!);
  }

  private async found(id: string): Promise<StoredDeployment> {
    const d = await this.d.store.deployment(id);
    if (!d) throw new HttpError('No such deployment.', 404);
    return d;
  }

  async setUsageToken(id: string, token: unknown): Promise<void> {
    await this.found(id);
    if (typeof token !== 'string' || !token.trim() || token.length > TOKEN_CHARS || /\s/.test(token.trim())) throw bad(`usageToken: the RUNNER_USAGE_TOKEN of the deployment, at most ${TOKEN_CHARS} characters.`);
    await this.d.vault.put(tokenRefOf(id), token.trim());
    await this.d.store.setUsageTokenRef(id, tokenRefOf(id));
  }

  async removeDeployment(id: string): Promise<void> {
    const d = await this.found(id);
    if (d.usageTokenRef) this.d.vault.remove(d.usageTokenRef);
    await this.d.store.removeDeployment(id);
  }

  async detail(id: string): Promise<DeploymentDetail> {
    const d = await this.found(id);
    return { deployment: shown(d), usage: await this.d.store.usage(id), feedback: await this.d.store.feedback(id) };
  }

  // ERZA calls out; the runner never calls in.
  async pull(id: string): Promise<UsageDay> {
    const d = await this.found(id);
    const token = d.usageTokenRef ? await this.d.vault.resolve(d.usageTokenRef) : null;
    if (!token) throw new HttpError('This deployment has no usage token; add the RUNNER_USAGE_TOKEN the client set.', 409);
    let counts;
    try { counts = await pullUsage(this.d.fetch, d.url, token, this.d.pull); } catch (e) {
      this.d.audit({ actor: 'person', area: 'workflows', action: 'delivery.usage-pulled', detail: `deployment ${d.id} (${d.audience}): refused`, outcome: 'refused' });
      throw new HttpError((e as Error).message, 502);
    }
    const day: UsageDay = { deploymentId: d.id, day: counts.day, release: counts.release, counts, costUsd: costOf(counts.tokens, this.d.priceOf), pulledAt: new Date().toISOString() };
    await this.d.store.putUsage(day);
    this.d.audit({ actor: 'person', area: 'workflows', action: 'delivery.usage-pulled', detail: `deployment ${d.id} (${d.audience}): ${counts.day}, release ${counts.release}, ${counts.messages} messages`, outcome: 'ok' });
    return day;
  }

  // A feedback file becomes draft eval cases and a missing-knowledge list; no workflow changes.
  async importFeedback(id: string, raw: unknown): Promise<DeliveryFeedback> {
    const d = await this.found(id);
    let imported;
    try { imported = importFeedback(raw, this.d.feedback); } catch (e) { throw bad((e as Error).message); }
    if (imported.audience !== d.audience) throw bad(`This feedback file is from "${imported.audience}", not from this deployment "${d.audience}".`);
    const record: DeliveryFeedback = { id: randomUUID(), deploymentId: d.id, importedAt: new Date().toISOString(), items: imported.items, drafts: imported.drafts, missing: imported.missing };
    await this.d.store.addFeedback(record);
    this.d.audit({ actor: 'person', area: 'workflows', action: 'delivery.feedback-imported', detail: `deployment ${d.id} (${d.audience}): ${record.items.length} items, ${record.drafts.length} draft cases`, outcome: 'ok' });
    return record;
  }
}
