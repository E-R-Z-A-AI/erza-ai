import { Puzzle } from 'lucide-react';
import type { PluginContents, PluginsResponse } from '../../../../contracts/api.ts';
import { plural } from '../../shared/format.ts';
import { Bay, Bidi, EmptyState, Notice, PathText } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

function Part({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return <li className="text-faint">{label}: none</li>;
  return (
    <li>
      <details>
        <summary className="cursor-pointer text-muted hover:text-ink">{plural(items.length, label)}</summary>
        <ul className="mt-0.5 ps-4 font-mono text-meta">{items.map((i) => <li key={i} className="break-all">{i}</li>)}</ul>
      </details>
    </li>
  );
}

function Plugin({ p }: { p: PluginContents }) {
  const runs = [p.mcpServers.length > 0 && 'its MCP servers start', p.hooks.length > 0 && 'its hooks run'].filter(Boolean).join(' and ');
  return (
    <div className="space-y-1.5 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <Bidi className="font-medium">{p.name}</Bidi>
        {p.version && <span className="text-meta text-faint">{p.version}</span>}
      </div>
      <ul className="grid grid-cols-1 gap-x-6 gap-y-1 text-note sm:grid-cols-2 lg:grid-cols-4">
        <li className="text-muted">{plural(p.skills, 'skill')}</li>
        <Part label="MCP server" items={p.mcpServers} />
        <Part label="hook" items={p.hooks} />
        <Part label="command" items={p.commands} />
      </ul>
      {runs && <p className="text-meta text-warn">Heads up: {runs} while the plugin is enabled in Claude Code.</p>}
      {p.problems.map((x) => <p key={x} className="text-meta text-bad">Problem: {x}</p>)}
      <details><summary className="cursor-pointer text-meta text-faint hover:text-ink">Details</summary><div className="mt-1 text-meta text-faint">{p.key}<div><PathText path={p.path} /></div></div></details>
    </div>
  );
}

export function PluginList() {
  const { data, error } = useResource<PluginsResponse>('/api/catalog/plugins');
  if (error) return <Notice tone="bad" title="Plugins">{error}</Notice>;
  if (!data) return <div className="text-body text-muted" role="status">Reading installed plugins…</div>;
  return (
    <div className="space-y-3">
      <p className="text-note text-faint">Read-only. To install or remove a plugin, use the <code>/plugin</code> command in Claude Code.</p>
      {data.errors.map((e) => <Notice key={e} tone="warn" title="Installed plugins">{e}</Notice>)}
      {data.plugins.length === 0
        ? <EmptyState icon={Puzzle} title="No installed plugin was found." />
        : <Bay title="Installed plugins" count={data.plugins.length}>{data.plugins.map((p) => <Plugin key={p.key} p={p} />)}</Bay>}
    </div>
  );
}
