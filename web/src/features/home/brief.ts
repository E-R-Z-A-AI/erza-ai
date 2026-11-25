import type { HomeResponse, InboxItem, SchedulesResponse, SessionSummary } from '../../../../contracts/api.ts';
import { plural } from '../../shared/format.ts';

export interface Fact { id: string; pill: string; text: string; link: { label: string; view: string } }

const STOPPED = new Set<string>(['failed', 'cancelled', 'interrupted', 'limited']);
const usd = (n: number) => `$${n.toFixed(2)}`;

function sessions(recent: SessionSummary[]): Fact | null {
  const finished = recent.filter((s) => s.status === 'completed').length;
  const stopped = recent.filter((s) => STOPPED.has(s.status));
  if (!finished && !stopped.length) return null;
  const pill = [finished ? `${finished} finished` : '', stopped.length ? `${stopped.length} stopped` : ''].filter(Boolean).join(' · ');
  return { id: 'sessions', pill, text: `Of the ${recent.length} most recent chats.${stopped[0] ? ` ${stopped[0].title} stopped.` : ''}`, link: { label: 'Chats', view: 'sessions' } };
}

function spend(usage: HomeResponse['usage'], now: Date): Fact | null {
  const today = usage.byDay.find((d) => d.day === now.toISOString().slice(0, 10))?.costUsd;
  if (!today) return null;
  const top = usage.byProject.filter((p) => p.costUsd).sort((a, b) => b.costUsd! - a.costUsd!)[0];
  return { id: 'spend', pill: `${usd(today)} today`, text: `Across all projects.${top ? ` ${top.projectName} is the biggest overall at ${usd(top.costUsd!)}.` : ''}`, link: { label: 'Dashboard', view: 'dashboard' } };
}

function schedules(list: SchedulesResponse | null): Fact | null {
  if (!list?.schedules.length) return null;
  const on = list.schedules.filter((s) => s.enabled).length;
  const off = list.schedules.length - on;
  return { id: 'schedules', pill: off ? `${plural(off, 'schedule')} not turned on` : `${plural(on, 'schedule')} on`, text: `${on} of ${list.schedules.length} schedules are turned on.`, link: { label: 'Schedules', view: 'schedules' } };
}

function kitBehind(items: InboxItem[]): Fact | null {
  const members = items.find((i) => i.id.startsWith('update:'))?.members;
  if (!members?.length) return null;
  return { id: 'kit', pill: `Kit behind in ${members.length}`, text: `${members.map((m) => `${m.projectName} is ${m.detail}`).join(', ')}.`, link: { label: 'Projects', view: 'projects' } };
}

function remote(home: HomeResponse): Fact | null {
  const { hosts, full } = home.remote;
  return hosts.length ? { id: 'remote', pill: 'Remote access on', text: `Remote access is on for ${hosts.join(', ')}${full ? ', and high-risk changes are allowed' : ''}.`, link: { label: 'Settings', view: 'settings' } } : null;
}

export function buildBrief(home: HomeResponse, schedulesList: SchedulesResponse | null, inbox: InboxItem[], now = new Date()): Fact[] {
  return [sessions(home.sessions.recent), spend(home.usage, now), schedules(schedulesList), kitBehind(inbox), remote(home)].filter((f): f is Fact => f !== null);
}
