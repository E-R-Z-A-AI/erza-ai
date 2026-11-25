import type { ValidationIssue } from '../../../../../../contracts/workflows.ts';
import { INPUT } from '../../../../shared/ui.tsx';
import { profileName } from '../../../../shared/words.ts';
import { Row, SELECT } from '../issues.tsx';
import type { FormProps } from '../forms.ts';
import { TemplateField } from '../TemplateField.tsx';
import { isPlaceholder } from '../../templates/placeholders.ts';
import { AnswerFormat } from './AnswerFormat.tsx';
import { FallbackProfiles } from '../FallbackProfiles.tsx';
import { setLimit, setMemory, type AgentConfig } from './agentModel.ts';

interface TabProps { config: AgentConfig; update: (c: AgentConfig) => void; f: FormProps; at: (path: string) => ValidationIssue[] }

export function ModelTab({ config, update, f, at }: TabProps) {
  const { profiles, readOnly } = f.ctx;
  const open = isPlaceholder(config.profileId);
  return (
    <Row label="Model" htmlFor={`wf-${f.node}-profileId`} hint="The model that does the thinking. The labels are the profiles you set up under Models." issues={at('profileId')}>
      <select id={`wf-${f.node}-profileId`} data-field="profileId" className={SELECT} disabled={readOnly || !profiles} value={open ? '' : config.profileId} onChange={(e) => update({ ...config, profileId: e.target.value })}>
        <option value="">{profiles ? 'Choose a model' : 'Loading…'}</option>
        {profiles?.map((p) => <option key={p.value} value={p.value} disabled={p.disabled}>{p.label}{p.disabled ? ' (not available)' : ''}</option>)}
        {config.profileId && !open && !profiles?.some((p) => p.value === config.profileId) && <option value={config.profileId}>{profileName(config.profileId)}</option>}
      </select>
      <div className="mt-3">
        <span className="text-label font-medium text-faint">If the provider fails before any tool ran</span>
        <FallbackProfiles id={`wf-${f.node}-fallbackProfileIds`} value={config.fallbackProfileIds} profiles={profiles} readOnly={readOnly} onChange={(next) => { const { fallbackProfileIds: _gone, ...rest } = config; update(next ? { ...rest, fallbackProfileIds: next } : rest as AgentConfig); }} />
      </div>
    </Row>
  );
}

export function PromptTab({ config, update, f, at }: TabProps) {
  return (
    <div className="space-y-4">
      <Row label="Instructions" htmlFor={`wf-${f.node}-prompt`} hint="What the agent should do. Insert values from earlier steps as templates." issues={at('prompt')}>
        <TemplateField id={`wf-${f.node}-prompt`} field="prompt" label="Instructions" multiline value={config.prompt} onChange={(prompt) => update({ ...config, prompt })} picks={f.picks} run={f.run} readOnly={f.ctx.readOnly} />
      </Row>
      <Row label="Keep the answer as" htmlFor={`wf-${f.node}-output`} hint="A name later steps use to find this answer." issues={at('output')}>
        <input id={`wf-${f.node}-output`} data-field="output" className={INPUT} disabled={f.ctx.readOnly} autoComplete="off" value={config.output} onChange={(e) => update({ ...config, output: e.target.value })} />
      </Row>
      <AnswerFormat config={config} update={update} f={f} at={at} />
    </div>
  );
}

const check = 'size-4 mt-0.5 shrink-0';

export function MemoryTab({ config, update, f, at }: TabProps) {
  const ro = f.ctx.readOnly;
  const window = config.memory.conversationWindow;
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label className="flex items-start gap-2 text-body"><input type="checkbox" className={check} disabled={ro} checked={window !== null} onChange={(e) => update(setMemory(config, { conversationWindow: e.target.checked ? 10 : null }))} />
          <span>Remember the conversation<span className="block text-note text-muted">For a chat or a repeated run, the agent sees what was said before.</span></span></label>
        {window !== null && (
          <label className="ms-6 flex items-center gap-2 text-note text-muted">Keep the last
            <input aria-label="Messages to keep" type="number" min={1} max={100} className={`${INPUT} w-20!`} disabled={ro} value={window} onChange={(e) => update(setMemory(config, { conversationWindow: e.target.value === '' ? 1 : Number(e.target.value) }))} /> messages
          </label>
        )}
      </div>
      <label className="flex items-start gap-2 text-body"><input type="checkbox" className={check} disabled={ro} checked={config.memory.erza.read} onChange={(e) => update(setMemory(config, { read: e.target.checked }))} />
        <span>Read ERZA memory<span className="block text-note text-muted">It can look up decisions, lessons and preferences you kept.</span></span></label>
      <label className="flex items-start gap-2 text-body"><input type="checkbox" className={check} disabled={ro} checked={config.memory.erza.write === 'offer'} onChange={(e) => update(setMemory(config, { write: e.target.checked ? 'offer' : 'off' }))} />
        <span>Offer what it learns<span className="block text-note text-muted">Offers wait in your Inbox. Nothing is kept until you accept it.</span></span></label>
      {at('').map((i, n) => <p key={n} className="text-note font-medium text-bad">{i.message}</p>)}
    </div>
  );
}

export function LimitsTab({ config, update, f, at }: TabProps) {
  const ro = f.ctx.readOnly;
  const num = (v: string) => (v === '' ? undefined : Number(v));
  return (
    <div className="space-y-4">
      <Row label="Most turns" htmlFor={`wf-${f.node}-turns`} hint="One turn is one model call, with any tools it asks for. Empty uses the server default." issues={at('maxTurns')}>
        <input id={`wf-${f.node}-turns`} type="number" min={1} max={100} className={INPUT} disabled={ro} value={config.limits.maxTurns ?? ''} onChange={(e) => update(setLimit(config, 'maxTurns', num(e.target.value)))} />
      </Row>
      <Row label="Most money (US dollars)" htmlFor={`wf-${f.node}-usd`} hint="The agent stops when this step has cost this much. Empty means no limit of its own." issues={at('maxUsd')}>
        <input id={`wf-${f.node}-usd`} type="number" min={0} step={0.1} className={INPUT} disabled={ro} value={config.limits.maxUsd ?? ''} onChange={(e) => update(setLimit(config, 'maxUsd', num(e.target.value)))} />
      </Row>
    </div>
  );
}
