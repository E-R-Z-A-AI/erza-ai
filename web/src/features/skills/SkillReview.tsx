import { ShieldAlert } from 'lucide-react';
import type { SkillDetail } from '../../../../contracts/api.ts';
import { bytes, plural } from '../../shared/format.ts';
import { ScanChecks } from '../../shared/ScanChecks.tsx';
import { Bidi } from '../../shared/ui.tsx';

export function SkillReview({ detail }: { detail: SkillDetail }) {
  const d = detail.disclosure;
  if (!d) return null;
  const list = (items: string[]) => <ul className="font-mono text-note">{items.map((i) => <li key={i} className="break-all">{i}</li>)}</ul>;
  const tools = detail.tools;
  return (
    <section className="space-y-2" aria-label="What this skill would bring">
      <h3 className="flex items-center gap-1.5 text-body font-semibold text-muted"><ShieldAlert className="size-4" aria-hidden /> What it would bring</h3>
      <p className="text-note text-muted">{plural(d.scripts.length, 'script')}, {plural(d.urls.length, 'link')}, {plural(d.secretPaths.length, 'mention')} of secret locations, {bytes(d.bytes)} in all. Read from its files; nothing was run.</p>
      {d.scripts.length > 0 && (
        <div>
          <div className="text-label font-medium text-faint">Scripts and how they would run</div>
          <ul className="font-mono text-note">{d.scripts.map((s) => <li key={s.path} className="flex justify-between gap-3"><span className="min-w-0 break-all">{s.path}</span><span className="shrink-0 text-faint">{s.interpreter}</span></li>)}</ul>
          <p className="mt-1 text-note text-muted">Scripts are listed, never run here. An agent may run one during a chat, under that agent's own permissions.</p>
        </div>
      )}
      {d.urls.length > 0 && <div><div className="text-label font-medium text-faint">Links mentioned</div>{list(d.urls)}</div>}
      {d.secretPaths.length > 0 && <div><div className="text-label font-medium text-warn">References to secret locations</div>{list(d.secretPaths)}</div>}
      <ScanChecks checks={d.checks} />
      {tools && (
        <div>
          <div className="text-label font-medium text-faint">Tools it names</div>
          <p className="text-note"><Bidi>{[...tools.builtin, ...tools.mcp].join(', ') || 'none'}</Bidi>{tools.mcp.length > 0 && ' (the MCP ones need that connection turned on)'}</p>
          {tools.unknown.length > 0 && <p className="text-note text-warn">Not recognised, availability unknown: {tools.unknown.join(', ')}</p>}
        </div>
      )}
    </section>
  );
}
