import { SESSION_ENDINGS, type DashboardActivity, type DashboardResponse } from '../../../../contracts/api.ts';
import { compact, money, span } from '../../shared/charts/format.ts';
import { LAYER_TITLE } from './look.ts';
import { RANGE_SPAN, sum } from './model.ts';

// A prompt written from the figures on screen; the person reads it in the session box and decides to send it.
export function briefPrompt(setup: DashboardResponse, a: DashboardActivity, scope: string): string {
  const lines = setup.layers.filter((l) => l.state !== 'ready').map((l) => `- ${LAYER_TITLE[l.id]}: ${l.summary}.${l.missing ? ` ${l.missing}` : ''}`);
  const tokens = a.usage.series.reduce((n, s) => n + sum(s.fresh) + sum(s.output), 0);
  const cached = a.usage.series.reduce((n, s) => n + sum(s.cached), 0);
  const cost = a.usage.series.reduce((n, s) => n + sum(s.cost), 0);
  const ended = SESSION_ENDINGS.map((k) => `${sum(a.sessions.ended[k])} ${k}`).join(', ');
  const runs = a.schedules.map((s) => `${s.title}: ${s.off ? `off (${s.off})` : `last ${s.runs.at(-1)?.outcome ?? 'none'}`}`).join('; ');
  const period = RANGE_SPAN[a.range];
  return [
    `Give me a brief using only the dashboard figures below (${scope}). Start with what needs my attention, then what ran, what it cost, and the one thing to do next. Say what you cannot tell from the figures.`,
    '',
    `Dashboard computed ${a.generatedAt}.`,
    `Now: ${a.now.running} chats running, ${a.now.waiting} requests waiting for my answer.`,
    lines.length ? `Setup needing a look:\n${lines.join('\n')}` : 'Setup: every layer in place.',
    `Chats ended ${period}: ${ended}. Typical turn time ${a.sessions.work.median === null ? 'unknown' : span(a.sessions.work.median)}. Evidence warned on ${a.sessions.evidence.warned} of ${a.sessions.evidence.finished}.`,
    `Usage ${period}: ${compact(tokens)} tokens of new input and output (${compact(cached)} more re-read from cache), ${money(cost)} reported${a.usage.costMissing.length ? ` (no cost reported by ${a.usage.costMissing.join(', ')})` : ''}.`,
    `Approvals ${period}: median answer ${a.approvals.wait.median === null ? 'none answered' : span(a.approvals.wait.median)}; asked most: ${a.approvals.commands.slice(0, 3).map((c) => `${c.command} (${c.asked})`).join(', ') || 'none'}.`,
    `Schedules: ${runs || 'none'}.`,
    `Memory: ${a.memory.total} entries, ${a.memory.waiting} proposals waiting.`,
  ].join('\n');
}
