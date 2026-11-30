import { useEffect, useRef, useState } from 'react';
import type { HealthResponse, LifecycleChecksResponse, ProjectListItem, ProjectSkillsResponse, SessionResponse } from '../../../../contracts/api.ts';
import { api, ApiError, newRequestId } from '../../shared/api.ts';
import { clearChatPersona, isolateNext, readChatPersona, readDraft, saveDraft, wantsIsolate } from '../../shared/draft.ts';
import { useFirstUseWords } from '../../shared/useFirstUseWords.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { useAgentProfiles } from '../agents/index.ts';
import { usePersonas } from '../personas/index.ts';
import { AskHere, useWorkflowChat, WorkflowReplies } from '../assistant/index.ts';
import { PlanOffer } from '../plans/index.ts';
import { RunsNotice, useRuns } from '../what-runs/index.ts';
import { AgentAbout } from './AgentAbout.tsx';
import { Composer } from './Composer.tsx';
import { DangerConfirm } from './DangerConfirm.tsx';
import { EffortSelect, effortProfileToSend } from './EffortSelect.tsx';
import { HeldControls } from './HeldControls.tsx';
import { IsolationHooks } from './IsolationHooks.tsx';
import { NewChatOptions, NO_OPTIONS, type ChatOptions } from './NewChatOptions.tsx';
import { ProjectPicker } from './ProjectPicker.tsx';
import { RuntimeProblems } from './RuntimeProblems.tsx';
import { BypassedLabel, RuntimeModeLines, RuntimeModeSelect } from './RuntimeModeSelect.tsx';
import { starters, type Starter } from './starters.ts';
import { useAgentChoice } from './useAgentChoice.ts';
import { useRulePersona } from './useRulePersona.ts';
import { useSources } from './useSources.ts';

// Providers, their modes and their caveats come from the bridge: this screen knows no runtime by name.
export function NewChat({ project, projects, health, healthError, onStarted, onGo, onChanged, onProject, ideas: given }: {
  project: ProjectListItem; projects: ProjectListItem[]; health: HealthResponse | null; healthError: string | null; ideas?: Starter[];
  onStarted: (id: string) => void; onGo?: (view: string) => void; onChanged: () => void; onProject?: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { w, language, dir } = useFirstUseWords();
  const attempt = useRef<string | null>(null);
  const [options, setOptions] = useState<ChatOptions>(() => ({ ...NO_OPTIONS, isolate: wantsIsolate(project.id) }));
  const { profiles, reload: reloadProfiles } = useAgentProfiles();
  const [prompt, setPromptState] = useState(() => readDraft(project.id));
  const agent = useAgentChoice({ projectId: project.id, prompt, stage: options.stage, health, profiles, paused: options.workflow !== null });
  const { providers, provider, profile, modes, mode, dangerous, runtime } = agent;
  const setPrompt = (text: string) => { attempt.current = null; setPromptState(text); saveDraft(project.id, text); };
  const sources = useSources(project.id);
  const [asPersona, setAsPersona] = useState<string | null>(readChatPersona);
  useEffect(clearChatPersona, []);
  const placed = usePersonas(project.id).personas;
  const persona = placed?.find((p) => p.id === asPersona) ?? null;
  const personaPick = { list: (placed ?? []).map((p) => ({ id: p.id, name: p.name, purpose: p.identity.purpose })), selected: asPersona, onPick: setAsPersona };
  const workflow = options.workflow;
  const flow = useWorkflowChat(project.id, workflow?.id ?? null);
  const byRule = useRulePersona(agent.auto?.fresh ? agent.auto.decision?.routing : null, asPersona, setAsPersona);
  const [effortPick, setEffortPick] = useState<string | null>(null);
  const suggestion = agent.auto?.decision?.effort;
  const effortProfile = effortProfileToSend(effortPick, agent.auto?.fresh ? suggestion : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [hooksBlocked, setHooksBlocked] = useState(false);
  const skills = useResource<ProjectSkillsResponse>(`/api/projects/${project.id}/skills`).data;
  const checks = useResource<LifecycleChecksResponse>('/api/lifecycle/checks').data?.checks;
  const signIn = checks?.find((c) => c.id === runtime);
  const runs = useRuns(project.id);

  useEffect(() => { if (window.matchMedia('(pointer: fine)').matches) box.current?.querySelector('textarea')?.focus(); }, []);

  const start = async (study = false, withoutIsolation = false) => {
    if ((!runtime && !asPersona) || busy) return;
    setConfirming(false); setHooksBlocked(false); setBusy(true); setError(null);
    const { stage, skillIds, skillSet, isolate } = options;
    const mcp = options.mcpIds ?? agent.mcpSuggestion?.suggested ?? null;
    try {
      const r = await api<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, requestId: (attempt.current ??= newRequestId()), prompt: sources.compose(prompt), ...(asPersona ? { personaId: asPersona } : { provider: runtime, mode, ...(dangerous ? { confirmDangerous: true } : {}) }), ...(skillIds ? { skills: skillIds } : {}), ...(skillIds && skillSet ? { skillSet } : {}), ...(mcp ? { mcp } : {}), ...(stage ? { stage } : {}), ...(isolate && project.git?.isRepository ? { isolate: true } : {}), ...(study ? { study: true } : {}), ...(withoutIsolation ? { withoutIsolation: true } : {}), ...(effortProfile ? { profile: effortProfile } : {}), ...(agent.decisionId ? { decisionId: agent.decisionId } : {}), ...(asPersona ? {} : profile ? { profileId: profile.id, ...(profile.model ? { model: profile.model } : {}) } : {}) } });
      setPrompt('');
      sources.clear();
      isolateNext(project.id, false);
      onStarted(r.session.id);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'isolation-hooks') setHooksBlocked(true); else setError((e as Error).message);
      void runs.reload();
    }
    finally { setBusy(false); }
  };
  // A profile made a moment ago may not be listed yet; it is read again until it is.
  useEffect(() => { if (!agent.pickedMissing) return; const t = setInterval(() => void reloadProfiles(), settings.sessionPollMs); return () => clearInterval(t); }, [agent.pickedMissing, reloadProfiles]);
  const [sendWhenReady, setSendWhenReady] = useState<string | null>(null);
  const waiting = sendWhenReady === prompt && agent.deciding;
  const canSend = workflow ? !flow.busy : ((asPersona ? persona !== null : (Boolean(runtime) && agent.ready) || agent.deciding) && runs.data?.state !== 'not-reviewed');
  const send = () => {
    if (workflow) return void flow.send(sources.compose(prompt)).then((sent) => { if (sent) { setPrompt(''); sources.clear(); } });
    if (!asPersona && agent.deciding) return setSendWhenReady(prompt);
    setSendWhenReady(null);
    if (!asPersona && dangerous && !agent.confirmed) setConfirming(true); else void start();
  };
  useEffect(() => { if (sendWhenReady === null) return; if (workflow || sendWhenReady !== prompt) setSendWhenReady(null); else if (agent.ready) send(); });
  const ideas = prompt.trim() ? [] : given ?? starters({ ...project, changedFiles: project.git?.changedFiles }, skills?.skills ?? [], settings.newChatSuggestions);
  const suggest = (text: string) => { setPrompt(text); requestAnimationFrame(() => { const el = box.current?.querySelector('textarea'); el?.focus(); el?.setSelectionRange(text.length, text.length); }); };
  const moveTo = onProject && ((id: string) => { if (prompt && !readDraft(id)) { saveDraft(id, prompt); setPrompt(''); } onProject(id); });

  return (
    <section aria-label="New chat" className="flex flex-1 flex-col">
      <div ref={box} className="mx-auto flex w-full max-w-(--read-w) flex-1 flex-col gap-5 max-lg:justify-end lg:justify-center lg:pb-[6vh]">
        <header className="flex flex-col items-center gap-2 text-center max-lg:my-auto">
          {project.personal
            ? <h2 className="display text-page leading-tight font-light text-ink" lang={language} dir={dir}>{w.work}</h2>
            : <><h2 className="display max-w-full text-page leading-tight font-light text-ink"><ProjectPicker project={project} projects={projects} onPick={moveTo} /></h2>
              <p lang={language} dir={dir} className="text-item text-muted">{w.work}</p></>}
        </header>
        <Composer label="Message" value={prompt} onChange={setPrompt} canSend={canSend} busy={busy || flow.busy} onGo={onGo} roomy
          className="max-lg:sticky max-lg:bottom-(--dock-b) max-lg:z-10 max-lg:order-last" placeholder={workflow ? (flow.replying ? 'Reply to the workflow' : 'Message the workflow') : w.describe}
          onSend={send}
          files={{ projectId: project.id, sessionId: null, sources }}
          tools={<>
            <NewChatOptions project={project} prompt={prompt} provider={provider} skills={skills} mcpSuggestion={agent.mcpSuggestion} value={options}
              lead={providers.length > 0 && agent.value && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <HeldControls held={workflow !== null} reason="The workflow decides who works on each step.">
                    <RuntimeModeSelect providers={providers} choices={agent.choices} value={agent.value} modes={modes} agentName={profile?.label ?? provider?.name} onChange={agent.choose} auto={agent.auto} onTest={agent.test} personas={personaPick} lines={false} />
                    <AgentAbout provider={provider} profile={profile} mode={modes.find((m) => m.value === mode)} signIn={signIn} />
                    <EffortSelect profiles={agent.effortProfiles} picked={effortPick} suggestion={agent.auto?.fresh ? suggestion : null} onChange={setEffortPick} />
                  </HeldControls>
                </div>
              )}
              onChange={(patch) => setOptions((o) => ({ ...o, ...patch }))} onGo={onGo} onChanged={onChanged} />
            {!workflow && <span data-chat-agent className="min-w-0 truncate text-note text-faint">{asPersona ? persona?.name : agent.value?.auto ? 'Auto' : profile?.label ?? provider?.name}</span>}
            {!workflow && !asPersona && dangerous && <BypassedLabel />}
          </>} />
        {!workflow && !asPersona && agent.value && <div className="-mt-3 flex flex-wrap empty:hidden"><RuntimeModeLines value={agent.value} agentName={profile?.label ?? provider?.name} auto={'idle' in agent.auto && agent.auto.idle ? undefined : agent.auto} hint={agent.hint} project={{ id: project.id, name: project.name }} risk={agent.risk} fallback={agent.fallback} /></div>}
        {workflow && <p role="status" className="text-center text-note text-muted">Sending to the workflow <Bidi className="font-medium text-ink">{workflow.name}</Bidi>; its reply shows here, no chat starts. <button type="button" className="text-live hover:underline" onClick={() => setOptions((o) => ({ ...o, workflow: null }))}>Send to an agent instead</button></p>}
        {workflow && <WorkflowReplies chat={flow} onGo={onGo} />}
        {asPersona && !workflow && <p role="status" className="text-center text-note text-muted">Chatting as <Bidi className="font-medium text-ink">{persona?.name ?? '…'}</Bidi>, with its instructions and limits.{byRule.rule && <> Your rule "<Bidi>{byRule.rule}</Bidi>" chose it.</>} <button type="button" className="text-live hover:underline" onClick={byRule.decline}>Use an agent instead</button></p>}
        {waiting && <p role="status" className="text-center text-note text-muted">Auto is choosing… your message is sent as soon as it has.</p>}
        <RunsNotice runs={runs} study={provider?.study} onStudy={() => void start(true)} onGo={onGo} />
        {!workflow && agent.auto?.fresh && agent.auto.decision?.plan && prompt.trim() && <PlanOffer projectId={project.id} prompt={sources.compose(prompt)} suggestion={agent.auto.decision.plan} onStarted={(id) => { setPrompt(''); sources.clear(); onStarted(id); }} />}
        {!workflow && <AskHere projectId={project.id} draft={prompt} canStart={canSend && !busy} onStart={send} />}
        <RuntimeProblems health={health} healthError={healthError} provider={provider} profile={profile} signIn={signIn} error={error} onGo={onGo} />
        {agent.pickedMissing && <p role="status" className="text-center text-note text-muted">The agent you picked is not available yet, so nothing is sent to another one. Pick an agent under Options, or wait a moment.</p>}
        {ideas.length > 0 && (
          <ul aria-label="Ways to start" className="flex flex-wrap justify-center gap-2">
            {ideas.map((idea) => (
              <li key={idea.label} className="flex max-w-full min-w-0">
                <button type="button" onClick={() => suggest(idea.prompt)}
                  className="min-w-0 rounded-full border border-rule px-3.5 py-1.5 text-note text-muted transition-colors hover:border-rule-strong hover:bg-raised hover:text-ink">
                  <Bidi className="line-clamp-1">{idea.label}</Bidi>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {hooksBlocked && <IsolationHooks projectId={project.id} agent={profile?.id ?? runtime ?? ''} mode={mode ?? ''} onCancel={() => setHooksBlocked(false)} onStart={(without) => void start(false, without)} />}
      <DangerConfirm open={confirming} runtime={profile?.label ?? provider?.name ?? ''} runtimeId={provider?.id ?? ''} unsandboxed={modes.find((m) => m.value === mode)?.unsandboxed === true} mode={modes.find((m) => m.value === mode)?.label ?? mode} onCancel={() => setConfirming(false)} onConfirm={() => void start()} />
    </section>
  );
}
