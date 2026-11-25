import { BadgeCheck, CircleDashed, Eye, FlaskConical, PenLine, Send, Wallet, type LucideIcon } from 'lucide-react';
import type { McpCapabilityClass, McpCuration } from '../../../../contracts/api.ts';
import type { StateLook, Tone } from '../../shared/status.ts';
import { Bidi, StateText } from '../../shared/ui.tsx';

const CAPABILITY: Record<McpCapabilityClass, { label: string; icon: LucideIcon; tone: Tone; hint: string }> = {
  read: { label: 'Reads', icon: Eye, tone: 'neutral', hint: 'Its tools read data from the service' },
  write: { label: 'Writes', icon: PenLine, tone: 'neutral', hint: 'Its tools create, change or delete records' },
  send: { label: 'Sends', icon: Send, tone: 'warn', hint: 'Its tools can send messages, comments or replies to other people' },
  spend: { label: 'Spends', icon: Wallet, tone: 'bad', hint: 'Its tools can move money, refund or charge' },
};

// What a curated server is, from its publisher's own documentation; "Official" only when the publisher is the service.
export function CurationBadges({ curation }: { curation: McpCuration }) {
  const official: StateLook = curation.official
    ? { label: 'Official', tone: 'ok', icon: BadgeCheck, hint: `Published by ${curation.service} itself` }
    : { label: `Published by ${curation.publisher}`, tone: 'neutral', icon: CircleDashed, hint: `Not published by ${curation.service}` };
  return (
    <div className="mt-1 space-y-0.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta">
        <StateText look={official} />
        {curation.capabilities.map((c) => <StateText key={c} look={CAPABILITY[c]} />)}
        {curation.status !== 'available' && <StateText look={{ label: curation.status === 'beta' ? 'Beta' : 'Experimental', tone: 'warn', icon: FlaskConical }} />}
        <StateText look={curation.tested.length ? { label: `Tested with ${curation.tested.join(', ')}`, tone: 'ok', icon: BadgeCheck } : { label: 'Not tested here', tone: 'neutral', icon: CircleDashed, hint: 'ERZA has not run this server with any agent' }} />
      </div>
      {curation.requirements.length > 0 && <Bidi as="div" className="text-meta text-muted">Needs: {curation.requirements.join('; ')}</Bidi>}
    </div>
  );
}
