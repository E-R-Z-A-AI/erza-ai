import type { InboxItem, InboxResponse } from '../../contracts/api.ts';
import type { Command } from '../context.ts';

const local = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }); };
const line = (i: InboxItem) => [`${local(i.since)}  ${i.title}`, `    ${[i.projectName, i.detail].filter(Boolean).join(' · ')}`, `    ${i.action?.label ?? i.open.label} in the app (${i.open.view})`].join('\n');

export const inbox: Command = async ({ api, emit }) => {
  const data = await api.get<InboxResponse>('/api/inbox');
  const more = data.total - data.items.length;
  const missing = data.unavailable.map((u) => `Could not read ${u.kind}: ${u.error}`);
  emit(data, [...(data.items.length ? data.items.map(line) : ['Nothing is waiting for you.']), ...(more > 0 ? [`…and ${more} more in the app.`] : []), ...missing].join('\n'));
  return 0;
};
