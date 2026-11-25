import type { ValidationIssue } from '../../../../../../contracts/workflows.ts';
import { Tabs } from '../../../../shared/ui.tsx';
import { GuardList } from '../guards/GuardList.tsx';
import type { FormProps } from '../forms.ts';
import { issuesAt } from '../issues.tsx';
import { AGENT_TABS, readAgent, TAB_LABEL, type AgentConfig, type AgentTab } from './agentModel.ts';
import { AuthorityTab } from './AuthorityTab.tsx';
import { LimitsTab, MemoryTab, ModelTab, PromptTab } from './BasicTabs.tsx';
import { KnowledgeTab } from './KnowledgeTab.tsx';
import { ToolsTab } from './ToolsTab.tsx';

const TAB_OF: Record<string, AgentTab> = { profileId: 'model', prompt: 'prompt', output: 'prompt', tools: 'tools', knowledge: 'knowledge', memory: 'memory', guards: 'guards', authority: 'authority', limits: 'limits' };
const PREFIX: Record<AgentTab, string> = { model: '', prompt: '', tools: 'tools', knowledge: 'knowledge', memory: 'memory', guards: 'guards', authority: 'authority', limits: 'limits' };

// The AI agent's settings, one tab per part of the node; the canvas chips open the same tabs.
export function AgentSettings(f: FormProps) {
  const config = readAgent(f.config);
  const update = (next: AgentConfig) => f.onChange(next as unknown as Record<string, unknown>);
  const at = (t: AgentTab) => (p: string): ValidationIssue[] => issuesAt(f.issues, f.node, t === 'model' || t === 'prompt' ? p : p ? `${PREFIX[t]}/${p}` : PREFIX[t]);
  const tab = f.tab;
  const count = (t: AgentTab) => (t === 'tools' ? config.tools.length : t === 'knowledge' ? config.knowledge.length : t === 'guards' ? config.guards.length : undefined);
  const elsewhere = f.issues.filter((i) => i.nodeId === f.node && i.edgeIndex === undefined).flatMap((i) => { const t = TAB_OF[/\/config\/([^/]+)/.exec(i.pointer)?.[1] ?? '']; return t && t !== tab ? [{ t, message: i.message }] : []; });
  const props = { config, update, f, at: at(tab) };
  return (
    <div className="space-y-3" data-agent-tabs>
      <Tabs wrap label="Agent settings" value={tab} onChange={f.onTab} tabs={AGENT_TABS.map((t) => ({ value: t, label: TAB_LABEL[t], count: count(t) || undefined }))} />
      {elsewhere.length > 0 && (
        <ul aria-label="Problems on other tabs" className="space-y-0.5">
          {elsewhere.map((e, n) => <li key={n}><button type="button" onClick={() => f.onTab(e.t)} className="text-start text-note font-medium text-bad underline-offset-2 hover:underline">{TAB_LABEL[e.t]}: {e.message}</button></li>)}
        </ul>
      )}
      <div role="tabpanel" aria-label={`${TAB_LABEL[tab]} settings`} data-tab={tab} className="space-y-3 pt-1">
        {tab === 'model' && <ModelTab {...props} />}
        {tab === 'prompt' && <PromptTab {...props} />}
        {tab === 'tools' && <ToolsTab {...props} />}
        {tab === 'knowledge' && <KnowledgeTab {...props} />}
        {tab === 'memory' && <MemoryTab {...props} />}
        {tab === 'guards' && <GuardList guards={config.guards} profiles={f.ctx.profiles} readOnly={f.ctx.readOnly} issues={at('guards')} onChange={(guards) => update({ ...config, guards })} />}
        {tab === 'authority' && <AuthorityTab {...props} />}
        {tab === 'limits' && <LimitsTab {...props} />}
      </div>
    </div>
  );
}
