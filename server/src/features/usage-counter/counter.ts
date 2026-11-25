import { VIEW_IDS, type UsageUnusedResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { isoDay } from '../../shared/time.ts';

const FILE = 'usage-counter.json';

// The tool names the MCP servers call the bridge with (mcp-server/*.ts); protocol names, not settings.
export const ERZA_TOOL_KEYS = ['knowledge-search', 'related-files', 'impact', 'file-outline', 'transcribe', 'ocr', 'memory-recall', 'session-search',
  'team/delegate', 'team/status', 'team/result', 'team/list', 'team/cancel',
  'personal/projects', 'personal/conversations', 'personal/knowledge-search', 'personal/everything', 'personal/handoff'] as const;

interface Day { views: Record<string, number>; tools: Record<string, number> }
interface Counts { days: Record<string, Day> }


// Screens opened and ERZA tools called, counted per day in ERZA's folder; counts only, nothing of what was asked.
export class UsageCounter {
  private readonly config: Config;
  private readonly store: Store;

  constructor(config: Config, store: Store) { this.config = config; this.store = store; }

  private counts(): Counts {
    const sound = (v: unknown) => isRecord(v) && isRecord(v.days) && Object.values(v.days).every((d) => isRecord(d) && isRecord(d.views) && isRecord(d.tools));
    return this.store.readJsonOrAside<Counts>(FILE, { days: {} }, sound);
  }

  private add(kind: keyof Day, name: string, now = new Date()): void {
    const counts = this.counts();
    const day = (counts.days[isoDay(0, now)] ??= { views: {}, tools: {} });
    day[kind][name] = (day[kind][name] ?? 0) + 1;
    const oldest = isoDay(this.config.usageCounterKeepDays, now);
    for (const d of Object.keys(counts.days)) if (d < oldest) delete counts.days[d];
    this.store.writeJson(FILE, counts);
  }

  view(id: string, now?: Date): boolean {
    if (!(VIEW_IDS as readonly string[]).includes(id)) return false;
    this.add('views', id, now);
    return true;
  }

  tool(key: string, now?: Date): void {
    if ((ERZA_TOOL_KEYS as readonly string[]).includes(key)) this.add('tools', key, now);
  }

  // complete: the counter has run for the whole window, so "unused" means unused, not "not counted yet".
  unused(days = this.config.usageUnusedDays, now = new Date()): UsageUnusedResponse {
    const counts = this.counts();
    const recorded = Object.keys(counts.days).sort();
    const from = isoDay(days, now);
    const used = { views: new Set<string>(), tools: new Set<string>() };
    for (const d of recorded) if (d >= from) for (const k of ['views', 'tools'] as const) for (const name of Object.keys(counts.days[d][k])) used[k].add(name);
    return {
      since: recorded[0] ?? null, days, complete: recorded.length > 0 && recorded[0] <= from,
      views: VIEW_IDS.filter((v) => !used.views.has(v)), tools: ERZA_TOOL_KEYS.filter((t) => !used.tools.has(t)),
    };
  }
}
