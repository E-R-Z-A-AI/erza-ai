import { randomUUID } from 'node:crypto';
import type { MemoryKind, MemoryProposal } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { scanText, stripHidden } from '../../shared/scan.ts';
import { looksSensitive, norm } from './cues.ts';
import type { ProposalQueue } from './proposals.ts';
import type { MemoryStore } from './store.ts';

export type OfferResult = 'proposed' | 'known' | 'turned-down' | 'paused';
export interface MemoryOffer { runId: string; text: string; kind: MemoryKind; why?: string }

interface Candidate { text: string; kind: MemoryKind; why?: string; projectId: string | null; sessionId: string; sessionTitle: string; source: MemoryProposal['source']; because?: string }
type Deps = { config: Config; memory: MemoryStore; queue: ProposalQueue };

function propose({ config, memory, queue }: Deps, o: Candidate): OfferResult {
  if (memory.settings().paused) return 'paused';
  const text = stripHidden(o.text).text.trim().slice(0, config.memoryEntryChars);
  const why = o.why ? stripHidden(o.why).text.trim().slice(0, config.memoryEntryChars) : undefined;
  if (!text || looksSensitive([text, why].join(' ')) || scanText([text, why].filter(Boolean).join('\n'), config).some((f) => f.kind === 'steering')) return 'turned-down';
  if ([...memory.current(), ...queue.list()].some((e) => norm(e.text) === norm(text))) return 'known';
  const p: MemoryProposal = {
    id: randomUUID(), kind: o.kind, text, ...(why ? { why } : {}), projectId: o.projectId, sessionId: o.sessionId,
    sessionTitle: redactSecrets(o.sessionTitle).text, source: o.source, ...(o.because ? { because: o.because } : {}), confidence: 1, createdAt: new Date().toISOString(),
  };
  if (!queue.held(p).offer) return 'turned-down';
  queue.add([p]);
  return 'proposed';
}

// A workflow's memory is a proposal like any model-written one: it waits for the person, and the same screening applies.
export const offerMemory = (d: Deps, o: MemoryOffer): OfferResult =>
  propose(d, { text: o.text, kind: o.kind as MemoryKind, why: o.why, projectId: null, sessionId: `workflow:${o.runId}`, sessionTitle: `Workflow run ${o.runId}`, source: 'model' });

// What the command line asks to remember waits in the page like any other proposal; the token file cannot write memory itself.
export const proposeFromCommandLine = (d: Deps, o: { text: string; kind: MemoryKind; projectId: string | null }): OfferResult =>
  propose(d, { ...o, sessionId: 'command-line', sessionTitle: 'Command line', source: 'rule', because: 'You asked ERZA to remember it from the command line.' });
