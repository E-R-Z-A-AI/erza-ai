import { describe, expect, it } from 'vitest';
import type { AgentProfile, HealthResponse } from '../../contracts/api.ts';
import { agentLook, agentsState, missingRuntimes, noAgentReady, readyAgents } from '../../web/src/features/agents/agentStatus.ts';

const profile = (over: Partial<AgentProfile>): AgentProfile => ({
  id: 'claude', label: 'Claude Code', runtime: 'claude', model: null, local: false, service: null, description: '', modes: [], available: true, problem: null, builtin: true, ...over,
});
type Provider = HealthResponse['providers'][number];
const provider = (id: string, found: boolean, inUse = true) => ({ id, name: id, tool: { found, fix: found ? undefined : `Install ${id}` }, inUse }) as unknown as Provider;
const health = (...providers: Provider[]) => ({ providers });

const claude = profile({});
const acp = profile({ id: 'acp:scripted', runtime: 'acp', builtin: false });
const local = profile({ id: 'local:qwen', runtime: 'codex', builtin: false, local: true });

describe('agentLook', () => {
  it('says Not installed for a built-in whose program is missing, even when the profile says available', () => {
    expect(agentLook(claude, { health: health(provider('claude', false)) }).label).toBe('Not installed');
  });
  it('says Ready for a built-in whose program is found', () => expect(agentLook(claude, { health: health(provider('claude', true)) }).label).toBe('Ready'));
  it('never calls a runtime with no program of its own Not installed', () => {
    const echo = profile({ id: 'echo', runtime: 'echo' as AgentProfile['runtime'] });
    const noProgram = { id: 'echo', name: 'Echo', tool: { found: false, path: null, version: null }, inUse: true } as unknown as Provider;
    expect(agentLook(echo, { health: health(noProgram) }).label).toBe('Ready');
    expect(missingRuntimes(health(noProgram))).toEqual([]);
  });
  it('does not judge a runtime the program check does not cover', () => expect(agentLook(acp, { health: health(provider('claude', false)) }).label).toBe('Ready'));
  it('says Needs attention when ERZA could not make it available', () => expect(agentLook(profile({ available: false, problem: 'x' })).label).toBe('Needs attention'));
  it('says Not checked yet for a local model with no tool test', () => expect(agentLook(local).label).toBe('Not checked yet'));
});

describe('readiness across screens', () => {
  it('counts no ready agent when every built-in is missing and nothing else is added', () => {
    expect(noAgentReady([claude], health(provider('claude', false)))).toBe(true);
  });
  it('an added program that is ready means some agent is ready', () => {
    expect(noAgentReady([claude, acp], health(provider('claude', false)))).toBe(false);
    expect(readyAgents([claude, acp], health(provider('claude', false)))).toEqual([acp]);
  });
  it('an untested local model is not counted as ready', () => expect(noAgentReady([local], health())).toBe(true));
  it('claims nothing until both answers are in', () => {
    expect(noAgentReady(null, health())).toBeNull();
    expect(noAgentReady([claude], null)).toBeNull();
  });
  it('lists only missing runtimes the person relies on', () => {
    expect(missingRuntimes(health(provider('claude', false), provider('codex', false, false), provider('grok', true))).map((p) => p.id)).toEqual(['claude']);
  });
});

describe('agentsState', () => {
  const codex = profile({ id: 'codex', label: 'Codex', runtime: 'codex' });
  it('is ready with one agent ready, even when another is not installed', () => expect(agentsState([claude, codex], health(provider('claude', true), provider('codex', false)))).toBe('ready'));
  it('is unchecked, not none, when a local model is all there is', () => expect(agentsState([local], health())).toBe('unchecked'));
  it('is none when nothing installed can work', () => expect(agentsState([claude], health(provider('claude', false)))).toBe('none'));
  it('is null while either answer is loading', () => { expect(agentsState(null, health())).toBeNull(); expect(agentsState([claude], null)).toBeNull(); });
});
