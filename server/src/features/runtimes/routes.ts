import { Hono } from 'hono';
import type { HealthResponse, NewChatDefaults, ToolInfo } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { perfCounts } from '../../shared/perf-counters.ts';
import { installHint } from '../lifecycle/index.ts';
import type { ProviderAdapter } from '../sessions/index.ts';
import type { Toolchain } from './toolchain.ts';

const MISSING = { found: false, path: null, version: null };
const withFix = <T extends ToolInfo>(id: string, t: T): T => (t.found ? t : { ...t, fix: installHint(id) });

export function runtimeRoutes({ config, toolchain, adapters, newChat, inUse }: { config: Config; toolchain: () => Promise<Toolchain>; adapters: () => ProviderAdapter[]; newChat: () => NewChatDefaults; inUse: () => Set<string> }): Hono {
  const app = new Hono();
  app.get('/api/health', async (c) => {
    // The bridge banner only asks whether ERZA answers; that never needs the version probes.
    if (c.req.query('ping') === '1') return c.json({ ok: true });
    const found = await toolchain();
    // Nothing in use yet (a fresh install): every runtime counts, so a machine with none still says so.
    const used = inUse();
    return c.json({
      ok: true,
      tools: found.tools.map((t) => withFix(t.id, t)),
      providers: adapters().map((a) => ({ ...a.descriptor, executable: a.executable(), bundled: a.bundledLabel, tool: withFix(a.descriptor.id, found.providers[a.descriptor.id] ?? MISSING), inUse: used.size === 0 || used.has(a.descriptor.id) })),
      limits: { maxRunningSessions: config.maxRunningSessions, approvalTimeoutMs: config.approvalTimeoutMs, handoffAt: config.handoffAt, handoffBlockCompact: config.handoffBlockCompact },
      newChat: newChat(),
      trial: config.trialEnabled,
    } satisfies HealthResponse);
  });
  if (config.perfMetrics) app.get('/api/debug/perf', (c) => c.json({ cpu: process.cpuUsage(), memory: process.memoryUsage(), resource: process.resourceUsage(), uptimeMs: Math.round(process.uptime() * 1000), counters: perfCounts() }));
  return app;
}
