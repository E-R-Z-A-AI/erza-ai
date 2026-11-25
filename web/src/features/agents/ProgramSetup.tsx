import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import type { AgentProfileResponse, AgentRuntimeInfo } from '../../../../contracts/api.ts';
import { cx, INPUT, Notice } from '../../shared/ui.tsx';
import EXAMPLES from './acp-examples.json';
import { createProfile } from './createAgent.ts';
import { Field, NameField, SaveRow } from './SetupParts.tsx';

const words = (v: string) => v.split(/\s+/).filter(Boolean);

// Another agent program that speaks the Agent Client Protocol: the command that starts it, filled in from a known one or typed.
export function ProgramSetup({ runtime, onCreated }: { runtime: AgentRuntimeInfo; onCreated: (r: AgentProfileResponse) => void }) {
  const [example, setExample] = useState<(typeof EXAMPLES)[number] | null>(null);
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const fill = (e: (typeof EXAMPLES)[number]) => { setExample(e); setCommand(e.command); setArgs(e.args.join(' ')); setLabel(e.name); };

  const save = async () => {
    setBusy(true); setFailure(null);
    // shortcut: arguments split on spaces, so one argument cannot contain a space; the full form has the same limit.
    try { onCreated(await createProfile({ label, runtime: runtime.id, command: command.trim(), args: words(args) })); } catch (e) { setFailure((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <p className="text-body text-muted">Any agent program that speaks the Agent Client Protocol (ACP) can work here. Start from one of these, or type the command its documentation gives.</p>
      <div role="group" aria-label="Known agent programs" className="flex flex-wrap gap-2">
        {EXAMPLES.map((e) => (
          <button key={e.name} type="button" aria-pressed={example === e} onClick={() => fill(e)}
            className={cx('h-8 rounded-box border px-3 text-body font-medium transition-colors', example === e ? 'border-live/60 bg-live-soft text-ink' : 'border-rule-strong bg-paper text-muted hover:bg-raised hover:text-ink')}>{e.name}</button>
        ))}
      </div>
      {example && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-note text-muted">
          {example.install}
          <a className="inline-flex items-center gap-1 font-medium text-live hover:underline" href={example.docs} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />How it starts in ACP mode</a>
        </p>
      )}
      <div className="grid grid-cols-1 max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Program" hint="Its name, if a terminal finds it, or its full path.">
          <input className={`${INPUT} font-mono`} value={command} onChange={(e) => setCommand(e.target.value)} spellCheck={false} dir="auto" />
        </Field>
        <Field label="Arguments" hint="Separated by spaces.">
          <input className={`${INPUT} font-mono`} value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} dir="auto" />
        </Field>
      </div>
      <p className="text-note text-muted">
        ERZA starts it in the project's folder without a shell, so on Windows a program installed with npm (a .cmd wrapper) cannot start: give node as the program and the full path to its script as the first argument.
        In a chat, each tool call it asks permission for comes to you to allow once; it may also run tools it does not ask about.
      </p>
      {command.trim() && <NameField value={label} onChange={setLabel} />}
      {failure && <Notice tone="bad" title="Not saved">{failure}</Notice>}
      {command.trim() && <SaveRow busy={busy} disabled={!label.trim()} onSave={() => void save()} note="ERZA checks that it can find the program; where the program sends your work is up to it." />}
    </div>
  );
}
