import { Globe2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { MemoryUse, ProjectListItem } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { isPersonalSpace, PERSONAL_NAME, projectName } from '../../shared/personalSpace.ts';
import { Bidi, ProjectMark, When } from '../../shared/ui.tsx';
import { IMPORT_NAME, type Origin } from './model.ts';

const plain = (t: string) => t.toLocaleLowerCase().replace(/[\p{P}\s]+/gu, ' ').trim();
const sameWords = (quote: string, text: string) => plain(text).includes(plain(quote)) || plain(quote).includes(plain(text));

const openSession = (id: string, projectId: string | null) => {
  if (!projectId) return;
  openSessionNext(projectId, id);
  window.location.hash = `/sessions/${projectId}`;
};

export function ProjectLabel({ id, projects }: { id: string | null; projects: ProjectListItem[] | null }) {
  if (id === null) return <span className="inline-flex items-center gap-1.5 text-ink"><Globe2 aria-hidden className="size-3.5" />All projects</span>;
  if (isPersonalSpace(id)) return <span className="text-ink">{PERSONAL_NAME}</span>;
  return <ProjectMark id={id} className="text-ink" name={<Bidi>{projectName(id, projects)}</Bidi>} />;
}

export function UsedLine({ use }: { use: MemoryUse | undefined }) {
  if (!use) return <span>Not used yet</span>;
  return <span>Used in {use.count} {use.count === 1 ? 'chat' : 'chats'}, last <When at={use.last} /></span>;
}

function SessionLink({ o }: { o: Origin }) {
  const s = o.session;
  const label = <>Chat{o.title && <>: <Bidi>{o.title}</Bidi></>}</>;
  return s?.projectId
    ? <button type="button" className="text-live hover:underline" onClick={() => openSession(s.id, s.projectId)}>{label}</button>
    : <>{label}</>;
}

function basedOn(o: Origin, text: string): ReactNode {
  const words = o.quote
    ? (o.from === 'person' && sameWords(o.quote, text) ? 'Your own words' : <>{o.from === 'reply' ? "The agent's reply" : 'You said'}: <Bidi>“{o.quote}”</Bidi></>)
    : o.by === 'rule' ? 'Your own sentence' : o.by === 'you' ? 'What you typed' : null;
  const where = o.by === 'import'
    ? <>Your {IMPORT_NAME[o.importedFrom ?? 'chatgpt']} history{o.title && <>: <Bidi>{o.title}</Bidi></>}</>
    : o.session ? <SessionLink o={o} /> : null;
  if (!words && !where) return 'Not recorded';
  return <>{words}{words && where && ' · '}{where}</>;
}

export function OriginRows({ o, text }: { o: Origin; text: string }) {
  return (
    <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-meta text-muted">
      <dt className="text-faint">Why</dt>
      <dd>{o.because ?? 'Not recorded'}{o.seen ? ` Also seen in ${o.seen} more ${o.seen === 1 ? 'chat' : 'chats'}.` : ''}</dd>
      <dt className="text-faint">Based on</dt>
      <dd className="min-w-0 break-words">{basedOn(o, text)}</dd>
    </dl>
  );
}
