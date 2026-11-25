import type { AgentProfile, CheckResult, HealthResponse, ProviderStatus } from '../../../../contracts/api.ts';
import { Download } from 'lucide-react';
import { AgentSetupNotice, installed, openAgentSetup, useNoAgentReady } from '../agents/index.ts';
import { Button, Notice } from '../../shared/ui.tsx';

// Only what stops or limits this chat; the agent's version and notes live behind its pill.
export function RuntimeProblems({ health, healthError, provider, profile, signIn, error, onGo }: {
  health: HealthResponse | null; healthError: string | null; provider: ProviderStatus | null; profile: AgentProfile | null; signIn?: CheckResult; error: string | null; onGo?: (view: string) => void;
}) {
  const none = useNoAgentReady(health) && !!onGo;
  const notSignedIn = provider && (!profile || profile.service === null) && signIn && /not signed in/.test(signIn.detail);
  return (
    <>
      {!health && healthError && <Notice tone="bad" title="The agents could not be checked">{healthError} Reload the page once the bridge is running.</Notice>}
      {health && !health.providers.length && <Notice tone="warn" title="No agent available">This bridge offers no agent, so a chat cannot start.</Notice>}
      {health && onGo && none && <AgentSetupNotice health={health} onGo={onGo} />}
      {provider && health && !installed(health, provider.id) && !none && (
        <Notice tone="bad" title={`${provider.name} is not installed`} action={<Button icon={Download} onClick={openAgentSetup}>Get it in setup</Button>}>
          {provider.executable !== null
            ? <>The configured executable <code dir="auto" className="bidi break-all">{provider.executable}</code> does not exist, so chats will fail until it does.</>
            : 'Chats on it cannot start until it is installed. Setup downloads it from its official source after you confirm.'}
        </Notice>
      )}
      {notSignedIn && <Notice tone="warn" title={`${provider.name} is not signed in`}>The chat will stop at the start. {signIn.fix}</Notice>}
      {provider?.notice && <Notice tone="warn" title={provider.notice.title}>{provider.notice.text}</Notice>}
      {error && <Notice tone="bad" title="Could not start the chat">{error}</Notice>}
    </>
  );
}
