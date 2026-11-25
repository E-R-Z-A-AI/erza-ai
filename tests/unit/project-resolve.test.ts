import { describe, expect, it } from 'vitest';
import { resolveProject, type ResolveProject } from '../../server/src/features/assistant/index.ts';

const limits = { clearRatio: 1.5, minScore: 2, cardWeight: 2, hitWeight: 1 };
const project = (id: string, name: string, extra: Partial<ResolveProject> = {}): ResolveProject => ({ id, name, aliases: [], cardText: '', lastActive: '', ...extra });
const resolve = (text: string, projects: ResolveProject[], extra: { currentProjectId?: string | null; hitProjectIds?: string[] } = {}) => resolveProject({ text, projects, currentProjectId: null, hitProjectIds: [], limits, ...extra });
const idOf = (r: ReturnType<typeof resolve>) => ('project' in r ? r.project.id : r.kind);

describe('project resolution', () => {
  const rota = project('rota', 'rota', { cardText: 'Clinic booking app. Angular, appointments, patients', lastActive: '2026-11-01' });
  const events = project('esb', 'events', { cardText: 'Football pitches booking. Flutter, venues, bookings', aliases: ['الملاعب'], lastActive: '2026-11-10' });
  const minutes = project('min', 'meeting-min', { aliases: ['المحاضر'], cardText: 'Meeting minutes writer' });

  it('takes a project named in the request, by name or alias, Arabic prefixes included', () => {
    expect(idOf(resolve('what changed in rota this week', [rota, events]))).toBe('rota');
    expect(idOf(resolve('شو صار بالمحاضر؟', [rota, minutes]))).toBe('min');
    expect(idOf(resolve('احجز في الملاعب', [rota, events]))).toBe('esb');
  });

  it('a name beats the project the question was asked from', () => {
    expect(idOf(resolve('how is events doing', [rota, events], { currentProjectId: 'rota' }))).toBe('esb');
    expect(resolve('how is it doing', [rota, events], { currentProjectId: 'rota' })).toMatchObject({ kind: 'current' });
  });

  it('a trial copy resolves to the real project and never stands in its way', () => {
    const trial = project('esb-t', 'events (trial)', { cardText: events.cardText, lastActive: '2026-11-12' });
    expect(idOf(resolve('events bookings', [trial, events]))).toBe('esb');
    expect(idOf(resolve('football venues', [trial, events]))).toBe('esb');
  });

  it('picks the one clear winner by card words and where the hits landed', () => {
    expect(idOf(resolve('patients appointments', [rota, events]))).toBe('rota');
    expect(idOf(resolve('where do we handle the slot lock', [rota, events], { hitProjectIds: ['esb', 'esb', 'esb', 'rota'] }))).toBe('esb');
  });

  it('answers across projects instead of asking when only file hits split between two', () => {
    expect(resolve('hello, can you understand me?', [rota, events], { hitProjectIds: ['esb', 'esb', 'rota', 'rota'] }).kind).toBe('none');
  });

  it('asks between two that fit about equally, the more recently worked one first', () => {
    const r = resolve('clinic venues', [rota, events]);
    expect(r.kind).toBe('ask');
    if (r.kind === 'ask') expect(r.candidates.map((p) => p.id)).toEqual(['esb', 'rota']);
  });

  it('answers across projects when the only words that fit are ones both share', () => {
    const orders = project('ord', 'OrdersDemo', { cardText: 'Orders platform. ASP.NET Core, EF Core, PostgreSQL', lastActive: '2026-11-20' });
    const nova = project('nova', 'NOVA', { cardText: 'Call centre console. ASP.NET Core, SignalR', lastActive: '2026-11-18' });
    expect(resolve('how many projects do we have and which ones use asp.net core', [orders, nova, rota]).kind).toBe('none');
    expect(resolve('which one uses signalr and postgresql', [orders, nova]).kind).toBe('ask');
  });

  it('is about all projects when nothing fits, and a word both share counts for little', () => {
    expect(resolve('what is the weather', [rota, events]).kind).toBe('none');
  });
});
