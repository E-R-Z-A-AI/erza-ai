import type { Context } from 'hono';
import type { Audit } from './audit.ts';

// Only these shapes, and only for a workflow exposed in token mode, are served on a tunnel host.
export const PUBLIC_PATHS: readonly { path: RegExp; methods: readonly string[]; ref: 'workflow' | 'run' }[] = [
  { path: /^\/hooks\/workflows\/([^/]+)$/, methods: ['POST', 'GET'], ref: 'workflow' },
  { path: /^\/forms\/([^/]+)$/, methods: ['GET', 'POST'], ref: 'workflow' },
  { path: /^\/forms\/runs\/([^/]+)\/[^/]+$/, methods: ['GET', 'POST'], ref: 'run' },
];

export type ExposedRef = { workflowId: string } | { runId: string };
export interface PublicGateDeps {
  hosts: readonly string[];
  exposed: (ref: ExposedRef) => Promise<boolean>;
  audit: Audit;
}

// A gap by design: a feature's routes are named in a shared file, because the guard is the one place every request passes. It holds no business rule beyond the two lists.
export function publicGate(d: PublicGateDeps): { check(c: Context): Promise<Response | 'allowed' | null> } {
  return {
    async check(c) {
      const host = c.req.header('host')?.toLowerCase();
      if (!host || !d.hosts.includes(host)) return null;
      const refuse = (why: string) => {
        d.audit({ actor: 'app', area: 'workflows', action: 'public inbound refused', detail: `tunnel host, ${why}`, outcome: 'refused' });
        return c.json({ error: 'Not found.' }, 404);
      };
      const rule = PUBLIC_PATHS.find((r) => r.path.test(c.req.path));
      if (!rule || !rule.methods.includes(c.req.method)) return refuse('path not public');
      let id: string;
      try { id = decodeURIComponent(rule.path.exec(c.req.path)![1]); } catch { return refuse('path not public'); }
      const open = await d.exposed(rule.ref === 'run' ? { runId: id } : { workflowId: id }).catch(() => false);
      return open ? 'allowed' : refuse('workflow not exposed');
    },
  };
}
