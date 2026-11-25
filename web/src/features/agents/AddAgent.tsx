import { Cloud, HardDrive, SquareTerminal, Wrench, X, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { AgentProbeResponse, AgentProfile, AgentProfileResponse, AgentRuntimeInfo } from '../../../../contracts/api.ts';
import { Button, cx, Notice, Panel } from '../../shared/ui.tsx';
import { LocalSetup } from './LocalSetup.tsx';
import { ProgramSetup } from './ProgramSetup.tsx';
import { ServiceSetup } from './ServiceSetup.tsx';
import { SetupResult } from './SetupResult.tsx';

export type AddChoice = 'local' | 'service' | 'program';
export const CHOICES: { id: AddChoice; icon: LucideIcon; title: string; line: string }[] = [
  { id: 'local', icon: HardDrive, title: 'A model on this computer', line: 'Ollama or LM Studio running here. Nothing leaves this computer.' },
  { id: 'service', icon: Cloud, title: 'A model from a service', line: 'Hugging Face, OpenRouter, Groq and others, with your own key.' },
  { id: 'program', icon: SquareTerminal, title: 'Another agent program', line: 'Gemini CLI, OpenCode, Hermes or any program that speaks ACP.' },
];

// Three plain ways in, each ending on the saved agent, its test and a chat; the full form stays one click away.
export function AddAgent({ initial, runtimes, onClose, onByHand, onSaved, onChat, onModels }: {
  initial: AddChoice | null; runtimes: AgentRuntimeInfo[]; onClose: () => void; onByHand: () => void; onSaved: () => void; onChat: (p: AgentProfile) => void; onModels: () => void;
}) {
  const [choice, setChoice] = useState<AddChoice | null>(initial);
  const [done, setDone] = useState<{ created: AgentProfileResponse; probe: AgentProbeResponse | null } | null>(null);
  const model = runtimes.find((r) => r.endpoint?.protocols.includes('ollama'));
  const program = runtimes.find((r) => !r.endpoint);
  const runtime = (id: string) => runtimes.find((r) => r.id === id)?.label ?? id;
  const created = (r: AgentProfileResponse, probe: AgentProbeResponse | null = null) => { setDone({ created: r, probe }); onSaved(); };
  const missing = <Notice tone="neutral" title="Not offered here">This copy of ERZA does not provide the program this needs. Set it up by hand instead.</Notice>;

  return (
    <Panel label="Add an agent" title="Add an agent" action={<Button tone="quiet" icon={X} onClick={onClose}>Close</Button>}>
      <div className="space-y-5 p-4">
        {done ? (
          <SetupResult created={done.created} runtime={runtime(done.created.profile.runtime)} probe={done.probe} onChat={onChat} onDone={onClose} onAnother={() => { setDone(null); setChoice(null); }} />
        ) : <>
          <div role="group" aria-label="What kind of agent" className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-2">
            {CHOICES.map((c) => {
              const on = choice === c.id;
              const Icon = c.icon;
              return (
                <button key={c.id} type="button" aria-pressed={on} onClick={() => setChoice(c.id)}
                  className={cx('flex items-start gap-3 rounded-box border px-3 py-3 text-start transition-[background-color,border-color]', on ? 'border-live/60 bg-live-soft' : 'border-rule-strong bg-paper hover:bg-raised')}>
                  <Icon aria-hidden className={cx('mt-0.5 size-5 shrink-0', on ? 'text-live' : 'text-faint')} />
                  <span className="min-w-0">
                    <span className="block text-item font-semibold text-ink">{c.title}</span>
                    <span className={cx('text-note text-muted', choice ? 'hidden md:block' : 'block')}>{c.line}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {choice === 'local' && (model ? <LocalSetup runtime={model} onCreated={created} onModels={onModels} /> : missing)}
          {choice === 'service' && (model ? <ServiceSetup runtime={model} onCreated={created} /> : missing)}
          {choice === 'program' && (program ? <ProgramSetup runtime={program} onCreated={(r) => created(r)} /> : missing)}
          <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-3 text-note text-muted">
            Know exactly what you want, such as a gateway in front of Claude Code?
            <Button tone="quiet" icon={Wrench} onClick={onByHand}>Set it up by hand</Button>
          </div>
        </>}
      </div>
    </Panel>
  );
}
