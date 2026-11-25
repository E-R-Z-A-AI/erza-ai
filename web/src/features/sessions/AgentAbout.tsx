import { Info } from 'lucide-react';
import { useId } from 'react';
import type { AgentProfile, CheckResult, ProviderMode, ProviderStatus } from '../../../../contracts/api.ts';
import { Bidi, Popover } from '../../shared/ui.tsx';

// The agent's version, sign-in and caveats: one click away, not under every new chat.
export function AgentAbout({ provider, profile, mode, signIn }: { provider: ProviderStatus | null; profile: AgentProfile | null; mode?: ProviderMode; signIn?: CheckResult }) {
  const id = useId();
  const name = profile?.label ?? provider?.name;
  if (!name) return null;
  const ownService = !profile || profile.service === null;
  const signedIn = signIn?.state === 'pass' ? 'Signed in.' : signIn && /not signed in/.test(signIn.detail) ? `Not signed in. ${signIn.fix ?? ''}` : 'Sign-in is checked when the chat starts.';
  return (
    <>
      <button type="button" popoverTarget={id} aria-haspopup="dialog" aria-label={`About ${name}`} title={`About ${name}`}
        className="inline-flex size-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-sunk hover:text-ink">
        <Info aria-hidden className="size-4" />
      </button>
      <Popover id={id} label={`About ${name}`} className="sm:w-[min(24rem,calc(100vw-2rem))]">
        {() => (
          <div className="space-y-2 px-4 py-3.5 text-meta text-muted">
            <div className="text-body font-semibold text-ink"><Bidi>{name}</Bidi></div>
            {profile?.description && <Bidi as="p">{profile.description}</Bidi>}
            {profile?.model && <p>Model <code className="text-ink">{profile.model}</code>{profile.local ? ', on this computer' : ''}.</p>}
            {provider && (
              <p>
                {provider.tool.found ? <>{provider.name} <code className="text-ink">{provider.tool.version}</code>. </>
                  : provider.executable === null ? <>The {provider.name} command is not on PATH; chats use the SDK's bundled binary. </>
                    : <span className="text-bad">Not found at <code dir="auto" className="bidi break-all">{provider.executable}</code>. </span>}
                {ownService && signedIn}
              </p>
            )}
            {mode && <p><span className="font-medium text-ink">{mode.label}</span>{mode.note ? `: ${mode.note}` : ''}</p>}
            {provider && !provider.capabilities.approvals && <p>{provider.name} cannot ask for approval here; it acts only within the mode chosen.</p>}
            {provider && provider.notes.length > 0 && <ul className="list-disc space-y-0.5 ps-4">{provider.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          </div>
        )}
      </Popover>
    </>
  );
}
