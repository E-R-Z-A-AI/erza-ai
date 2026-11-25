import type { SessionRecord } from '../../../../contracts/api.ts';

const Id = ({ children }: { children: string }) => <span className="font-mono text-note break-all">{children}</span>;

export function ModelFact({ record }: { record: Pick<SessionRecord, 'requestedModel' | 'observedModel'> }) {
  const { requestedModel: asked, observedModel: seen } = record;
  if (asked && seen && asked === seen) return <span className="block"><Id>{asked}</Id> <span className="text-meta text-muted">(asked and reported)</span></span>;
  return (
    <span className="block space-y-1">
      {asked && <span className="block"><span className="block text-meta text-faint">Asked</span><Id>{asked}</Id></span>}
      {seen && <span className="block"><span className="block text-meta text-faint">Agent reports</span><Id>{seen}</Id></span>}
    </span>
  );
}
