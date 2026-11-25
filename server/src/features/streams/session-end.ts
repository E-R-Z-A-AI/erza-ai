import type { Config } from '../../shared/config.ts';
import { touchedStreams } from './touched.ts';

export interface SessionEndDeps {
  config: Config;
  streams: (projectId: string) => { id: string; paths: string[] }[];
  written: (projectId: string, sessionId: string, root: string) => string[];
  note: (note: { title: string; message: string; projectId: string }) => void;
}

export function streamsAfterSession(deps: SessionEndDeps) {
  const told = new Set<string>();
  return (record: { id: string; projectId: string; root: string; title: string }): void => {
    const streams = deps.streams(record.projectId);
    if (!streams.length) return;
    const ids = touchedStreams(streams, deps.written(record.projectId, record.id, record.root)).filter((id) => !told.has(`${record.id}:${id}`));
    for (const id of ids) {
      told.add(`${record.id}:${id}`);
      deps.note({ projectId: record.projectId, title: `Stream ${id} may need updating or closing`, message: `The session "${record.title}" changed files stream ${id} covers. Open Harness, Handoffs to update or close it.` });
    }
  };
}
