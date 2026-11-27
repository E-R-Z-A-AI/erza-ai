import path from 'node:path';
import { LABELS, textLabels, type Label } from './labels.ts';
import { commandReads } from './command-reads.ts';
import { commandSink, toolSink, type SinkRules } from './sinks.ts';

export interface GuardSettings { on: boolean; mode: 'block' | 'warn'; sinks: string[]; bridgePort?: number }
export interface GuardEvent { kind: string; phase?: string; toolId?: string; name?: string; output?: string }
export interface GuardCall { command?: string; paths?: string[]; reads?: string[] }
export interface GuardVerdict { block: boolean; reason: string }

const REFUSED: readonly Label[] = ['secret', 'private-file'];
const WATCHED: readonly Label[] = ['secret', 'private-file', 'personal'];

export class DataGuard {
  private readonly held = new Map<Label, string>();
  private readonly calls = new Map<string, string>();
  localServers = new Set<string>();

  private settings: GuardSettings;
  private readonly isPrivate: (file: string) => boolean;

  constructor(settings: GuardSettings, isPrivate: (file: string) => boolean) {
    this.settings = settings;
    this.isPrivate = isPrivate;
  }

  // The effective policy may turn the guard on or make it block; it never loosens what the settings set.
  tighten(policy: { on: boolean; mode: 'block' | 'warn' }): void {
    this.settings = { ...this.settings, on: this.settings.on || policy.on, mode: this.settings.mode === 'block' || policy.mode === 'block' ? 'block' : 'warn' };
  }

  labels(): Label[] { return LABELS.filter((l) => this.held.has(l)); }
  sources(): { label: Label; source: string }[] { return this.labels().map((label) => ({ label, source: this.held.get(label)! })); }
  clear(label: Label): string | undefined { const source = this.held.get(label); this.held.delete(label); return source; }

  hold(label: Label, source: string): void {
    if (!this.held.has(label)) this.held.set(label, source);
  }

  private rules(): SinkRules { return { tools: this.settings.sinks, localServers: this.localServers }; }

  see(event: GuardEvent): void {
    if (!this.settings.on || event.kind !== 'tool') return;
    if (event.phase === 'call' && event.toolId && event.name) { this.calls.set(event.toolId, event.name); return; }
    if (event.phase !== 'result') return;
    const tool = this.calls.get(event.toolId ?? '') ?? 'a tool';
    if (toolSink(tool, this.rules())) this.hold('external', tool);
    for (const label of textLabels(event.output ?? '')) this.hold(label, `a result of ${tool}`);
  }

  // An unattended run has nobody to warn, so a secret or private file there blocks a sink whatever the mode.
  screen(tool: string, call: GuardCall, unattended = false): GuardVerdict | null {
    if (!this.settings.on) return null;
    for (const file of [...(call.reads ?? []), ...(call.paths ?? []), ...commandReads(call.command)]) if (this.isPrivate(file)) this.hold('private-file', `${tool} on ${path.basename(file)}`);
    const sink = toolSink(tool, this.rules()) ?? commandSink(call.command, this.settings.bridgePort);
    if (!sink) return null;
    const hits = WATCHED.filter((l) => this.held.has(l));
    if (!hits.length) return null;
    const seen = hits.map((l) => `${l} (${this.held.get(l)})`).join(', ');
    const block = (unattended || this.settings.mode === 'block') && hits.some((l) => REFUSED.includes(l));
    return { block, reason: `This session has seen ${seen}; ${sink} could send it off this computer.${block ? ' Allow sending again in the session\'s data panel, or start a new session.' : ''}` };
  }
}
