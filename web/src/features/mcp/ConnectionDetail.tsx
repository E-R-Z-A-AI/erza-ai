import { LogIn, LogOut, Play, ShieldCheck, Trash2, Zap } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { MCP_TOOL_RULES, type HealthResponse, type McpConnection, type McpProjectTools, type McpToolRule, type ProjectListItem } from '../../../../contracts/api.ts';
import { duration, when } from '../../shared/format.ts';
import { Bidi, Button, INPUT, DetailHead, DetailPanel, Details, Facts, NextStep, Notice, ProjectMark, When } from '../../shared/ui.tsx';
import { WORDS } from '../../shared/words.ts';
import { BUILTIN, connectionLook, connectionSummary, testNote } from './look.ts';

const RULE_LABEL: Record<McpToolRule, string> = { allow: 'Allow', ask: 'Ask', deny: 'Deny' };

function signInHint(c: McpConnection): string {
  if (c.origins.includes('Codex')) return `Run "codex mcp login ${c.name}" in a terminal, then test again.`;
  if (c.origins.includes('Claude Code')) return 'Sign in from Claude Code (/mcp in a Claude session), then test again.';
  if (c.removable) return 'Remove this connection and add it again with the header the server expects.';
  return 'Sign in where this server is configured, then test again.';
}

function whereText(c: McpConnection, project: ProjectListItem | null, on: boolean): string {
  const from = c.origins.includes(BUILTIN) ? 'Ships with ERZA' : c.origins.includes('This repository') ? "From this repository's .mcp.json" : `Set up in ${c.origins.join(', ')}`;
  return project ? `${from} · ${on ? WORDS.on : WORDS.off} in ${project.name}` : from;
}

// Most services register ERZA as a client by themselves; one that does not (Google) needs a client id the person created.
function SignIn({ c, busy, redirect, onSignIn }: { c: McpConnection; busy: string | null; redirect?: string; onSignIn: (client?: { clientId: string; clientSecret: string }) => void }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  return (
    <NextStep note="Opens the service's sign-in page in your browser. ERZA keeps the token on this computer, encrypted for your Windows user (an owner-only file on other systems), and renews it; every agent gets it."
      extra={(
        <Details label="Use your own OAuth client">
          <div className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
            <label className="text-meta text-faint">Client ID<input value={clientId} onChange={(e) => setClientId(e.target.value)} className={`mt-1 ${INPUT}`} autoComplete="off" /></label>
            <label className="text-meta text-faint">Client secret (if it has one)<input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} className={`mt-1 ${INPUT}`} autoComplete="off" /></label>
          </div>
          <p className="mt-1 text-meta text-muted">Only for a service that does not register clients itself, such as Google. Give the client this redirect address: {redirect ? <code className="break-all font-mono text-ink">{redirect}</code> : 'the one ERZA reports'}.</p>
        </Details>
      )}>
      <Button tone="primary" icon={LogIn} busy={busy === `sign-in:${c.id}`} onClick={() => onSignIn(clientId.trim() ? { clientId: clientId.trim(), clientSecret: clientSecret.trim() } : undefined)}>Sign in to {c.name}</Button>
    </NextStep>
  );
}

export function ConnectionDetail({ c, project, on, tools, health, busy, redirect, onTest, onTrust, onSignIn, onSignOut, onToggle, onApprove, onRule, onUse, onRemove, onClose }: {
  c: McpConnection; project: ProjectListItem | null; on: boolean; tools: McpProjectTools | undefined; health?: HealthResponse | null; busy: string | null; redirect?: string;
  onTest: () => void; onTrust: () => void; onSignIn: (client?: { clientId: string; clientSecret: string }) => void; onSignOut: () => void; onToggle: (on: boolean) => void; onApprove: () => void; onRule: (tool: string, rule: McpToolRule) => void; onUse: () => void; onRemove: () => void; onClose: () => void;
}) {
  const usable = !c.projectId || c.projectId === project?.id;
  const rulesHere = Boolean(project) && usable && !c.needsTrust;
  const pin = project && on ? tools?.pin : undefined;
  const here = project ? <Bidi>{project.name}</Bidi> : null;
  const test = (label: string, tone: 'primary' | 'quiet' = 'primary') => <Button tone={tone} icon={Zap} busy={busy === `test:${c.id}`} onClick={onTest}>{label}</Button>;
  const turnOff = on && <Button tone="quiet" busy={busy === `toggle:${c.id}`} onClick={() => onToggle(false)}>{WORDS.turnOff} for {here}</Button>;

  let step: ReactNode;
  if (c.needsTrust) {
    step = <NextStep note="It comes from the repository's .mcp.json, so nothing starts it until you trust it. Check what it runs under Details first.">
      <Button tone="primary" icon={ShieldCheck} busy={busy === `trust:${c.id}`} onClick={onTrust}>{WORDS.trust}</Button>
    </NextStep>;
  } else if (c.signIn && c.health.state === 'needs-auth') {
    step = <SignIn c={c} busy={busy} redirect={redirect} onSignIn={onSignIn} />;
  } else if (c.health.state !== 'connected') {
    step = <NextStep note={testNote(c)}>{test(c.health.state === 'untested' ? WORDS.test : WORDS.testAgain)}{turnOff}</NextStep>;
  } else if (pin?.state === 'changed') {
    step = <NextStep note={<>Chats in {here} do not get it until you approve the new tools.</>}
      extra={<ul className="space-y-0.5 rounded-box border border-rule px-3 py-2 text-note">{pin.changes.map((x) => <li key={x.tool}><code className="break-all">{x.tool}</code> <span className="text-muted">{x.change}</span></li>)}</ul>}>
      <Button tone="safe" icon={ShieldCheck} busy={busy === `approve:${c.id}`} onClick={onApprove}>Approve the changes</Button>{turnOff}
    </NextStep>;
  } else if (pin?.state === 'unpinned') {
    step = <NextStep note="If its tools change later, chats stop getting it until you look again.">
      <Button tone="safe" icon={ShieldCheck} busy={busy === `approve:${c.id}`} onClick={onApprove}>Approve these tools</Button>{turnOff}
    </NextStep>;
  } else if (pin?.state === 'not-checked') {
    step = <NextStep note={<>Its tools have not been compared with what you approved since ERZA started. {testNote(c)}</>}>{test(WORDS.test)}{turnOff}</NextStep>;
  } else if (project && usable && on) {
    step = <NextStep note={<>Opens a new chat in {here} with its tools available.</>}>
      <Button tone="primary" icon={Play} onClick={onUse}>Use it in {here}</Button>{turnOff}
    </NextStep>;
  } else if (project && usable) {
    step = <NextStep note={<>New chats in {here} get its tools. Each tool asks you first unless you change it below.</>}>
      <Button tone="primary" busy={busy === `toggle:${c.id}`} onClick={() => onToggle(true)}>{WORDS.turnOn} for {here}</Button>{test(WORDS.testAgain, 'quiet')}
    </NextStep>;
  } else {
    step = <NextStep note={project ? 'It belongs to another project and can be turned on only there.' : 'Choose a project to turn it on there.'}>{test(WORDS.testAgain, 'quiet')}</NextStep>;
  }

  return (
    <DetailPanel label={`Connection ${c.name}`} anchor={c.id} onClose={onClose}>
      <DetailHead title={<span className="break-all">{c.name}</span>} summary={<Bidi>{connectionSummary(c)}</Bidi>} look={connectionLook(c, pin?.state)} where={<Bidi>{whereText(c, project, on)}</Bidi>} />
      {c.health.error && <Notice tone={c.health.state === 'needs-auth' ? 'warn' : 'bad'} title={c.health.state === 'needs-auth' ? 'The server asked for sign-in' : 'The last test failed'}><Bidi className="break-words">{c.health.error}</Bidi>{c.health.state === 'needs-auth' && !c.signIn && <span className="mt-1 block font-medium">{signInHint(c)}</span>}</Notice>}
      {step}
      {c.signIn === 'signed-in' && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
          Signed in through ERZA; chats get its token.
          <Button tone="quiet" icon={LogOut} busy={busy === `sign-out:${c.id}`} onClick={onSignOut}>Sign out</Button>
        </p>
      )}

      {c.health.state === 'connected' && (
        <section className="space-y-1.5">
          <h3 className="text-body font-semibold text-muted">Tools <span className="font-normal text-faint">{c.health.tools.length}</span></h3>
          {rulesHere && <p className="text-meta text-faint">For each tool in {here}: Allow (still logged), Ask you, or Deny (the agent never sees it).</p>}
          {c.health.tools.length === 0 ? <p className="text-body text-faint">The server offers no tools.</p> : (
            <ul className="divide-y divide-rule rounded-box border border-rule">
              {c.health.tools.map((t) => (
                <li key={t.name} className="flex items-start gap-2 px-3 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-note font-semibold break-all">{t.name}</div>
                    {t.description && <Bidi className="line-clamp-3 text-note break-words text-muted">{t.description}</Bidi>}
                  </div>
                  {rulesHere && (
                    <select aria-label={`${t.name} in ${project!.name}`} value={tools?.rules[t.name] ?? 'ask'} disabled={busy === `rule:${c.id}:${t.name}`}
                      onChange={(e) => onRule(t.name, e.target.value as McpToolRule)}
                      className="h-7 shrink-0 rounded-cell border border-field bg-paper px-1.5 text-meta text-ink">
                      {MCP_TOOL_RULES.map((r) => <option key={r} value={r}>{RULE_LABEL[r]}</option>)}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Details>
        <Facts rows={[
          ['Transport', c.transport === 'stdio' ? 'Local program (stdio)' : c.transport === 'sse' ? 'Remote (SSE)' : 'Remote (HTTP)'],
          [c.transport === 'stdio' ? 'Runs' : 'Address', <code dir="auto" className="bidi break-all">{c.target}</code>],
          ['Configured in', c.origins.join(', ')],
          [c.transport === 'stdio' ? 'Environment' : 'Headers', c.secretKeys.length ? <><code className="break-all">{c.secretKeys.join(', ')}</code><span className="block text-note text-muted">Names only. Their values stay in the bridge.</span>{c.secretsInClear && <span className="block text-note text-warn">Not encrypted: this computer has no vault, so they sit in a file only you can read. Set ACC_VAULT_PASSPHRASE to encrypt them.</span>}</> : 'none'],
          ['Server', c.health.server ?? '—'],
          ['Last test', c.health.checkedAt ? `${when(c.health.checkedAt)} · ${duration(c.health.durationMs)}` : 'never'],
          ...(pin?.approvedAt ? [['Approved', <When at={pin.approvedAt} />] as [string, ReactNode]] : []),
          ...(project ? [['Project', <ProjectMark id={project.id} name={here} />] as [string, ReactNode]] : []),
        ]} />
        <section className="space-y-1.5">
          <h3 className="text-body font-semibold text-muted">Per agent</h3>
          <ul className="space-y-1 text-note">
            {(health?.providers ?? []).map((p) => (
              <li key={p.id}><span className="font-medium">{p.name}:</span> <span className="text-muted">{!p.capabilities.mcp ? 'not offered this connection by the app.' : p.capabilities.approvals ? 'offered it in chats; a tool call that needs approval comes to you.' : 'offered it in chats; a tool call that needs approval is refused, because it cannot ask.'}</span></li>
            ))}
          </ul>
          <p className="text-meta text-faint">Connected means the server answered and listed its tools. An agent may still refuse a call, and a tool may still fail.</p>
        </section>
        {c.origins.includes(BUILTIN) && <p className="text-note text-muted">It works through the services set up in ERZA instead of the chat's own model. Off until you turn it on for a project; each call still comes to you for approval unless you allow the tool.</p>}
        {!c.removable && !c.needsTrust && !c.origins.includes(BUILTIN) && <p className="text-note text-muted">An agent this server is configured in loads it in its own chats already. Turning it on for a project also offers it to the other agents in chats started there.</p>}
        {c.removable && <Button tone="danger" icon={Trash2} busy={busy === `remove:${c.id}`} onClick={onRemove}>Remove connection</Button>}
      </Details>
    </DetailPanel>
  );
}
