import { BROWSER_SITE_DECISIONS, type BrowserSiteDecision, type BrowserSiteRule } from '../../../../contracts/browser.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { SavedRows } from './saved-rows.ts';
import { under } from './classify.ts';

export interface SiteRules { allow: string[]; never: string[] }
export interface SiteDeps { config: Config; rows: SavedRows; audit: Audit; changed: (projectId: string, rules: SiteRules) => void; now?: () => Date }

// A host name the way the browser sees it (international names in their xn-- form), without scheme, port or path.
export function checkedDomain(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/\.$/, '') : '';
  let host = '';
  try { host = new URL(`https://${text}/`).hostname; } catch { /* refused below */ }
  if (!text || host !== text || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) throw new HttpError('domain must be a site name such as example.com, without https:// or a path.', 422);
  return host;
}

export const neverRefusal = (host: string, rules: SiteRules): string | null => {
  const hit = rules.never.find((d) => under(host.toLowerCase(), d));
  return hit ? `this project never opens ${hit} in the agent browser (Permissions, browser sites)` : null;
};

// The authority domains a rule lets the agent act on without asking: the domain itself and its subdomains.
export const allowedBy = (authority: Iterable<string>, rules: SiteRules): string[] => [...authority].filter((d) => rules.allow.some((a) => under(d, a)));

// The project's own rules for sites, set by the person on the Permissions screen.
export class BrowserSites {
  private readonly d: SiteDeps;
  private readonly now: () => Date;

  constructor(deps: SiteDeps) { this.d = deps; this.now = deps.now ?? (() => new Date()); }

  async list(projectId: string): Promise<BrowserSiteRule[]> {
    return (await this.d.rows.sites(projectId)).map((s) => ({ ...s, ...(s.decision === 'allow' ? { risk: 'loosens' as const } : {}) }));
  }

  async rules(projectId: string): Promise<SiteRules> {
    const rows = await this.d.rows.sites(projectId);
    return { allow: rows.filter((r) => r.decision === 'allow').map((r) => r.domain), never: rows.filter((r) => r.decision === 'never').map((r) => r.domain) };
  }

  async set(projectId: string, rawDomain: unknown, rawDecision: unknown): Promise<BrowserSiteRule> {
    const domain = checkedDomain(rawDomain);
    if (!BROWSER_SITE_DECISIONS.includes(rawDecision as BrowserSiteDecision)) throw new HttpError(`decision must be one of ${BROWSER_SITE_DECISIONS.join(', ')}.`);
    const decision = rawDecision as BrowserSiteDecision;
    const rows = await this.d.rows.sites(projectId);
    if (!rows.some((r) => r.domain === domain) && rows.length >= this.d.config.browserSitesMax) throw new HttpError(`A project keeps at most ${this.d.config.browserSitesMax} browser site rules (ACC_BROWSER_SITES_MAX).`, 409);
    const row = { domain, decision, by: 'person', at: this.now().toISOString() };
    await this.d.rows.setSite(projectId, row);
    this.d.audit({ actor: 'person', area: 'browser', action: 'browser site rule set', projectId, detail: `${domain}: ${decision === 'allow' ? 'the agent acts there without asking' : 'never opened'}`, outcome: 'done' });
    this.d.changed(projectId, await this.rules(projectId));
    return { ...row, ...(decision === 'allow' ? { risk: 'loosens' as const } : {}) };
  }

  async remove(projectId: string, rawDomain: unknown): Promise<void> {
    const domain = checkedDomain(rawDomain);
    if (!(await this.d.rows.removeSite(projectId, domain))) throw new HttpError('This project has no rule for that site.', 404);
    this.d.audit({ actor: 'person', area: 'browser', action: 'browser site rule removed', projectId, detail: domain, outcome: 'removed' });
    this.d.changed(projectId, await this.rules(projectId));
  }
}
