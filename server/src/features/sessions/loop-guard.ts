import { ERZA_BROWSER_LOOK_TOOLS } from '../../../../contracts/agent-tools.ts';

export type LoopAction = 'off' | 'warn' | 'stop';
export interface LoopLimits { repeat: number; window: number; action: LoopAction }
export interface LoopVerdict { stop: boolean; text: string }

// Watches one turn's tool calls for the same call over and over, or two calls taking turns, which burns steps and money.
// It warns once at the limit; at twice the limit it stops the turn when told to, or always when nobody is watching.
export class LoopGuard {
  private readonly recent: string[] = [];
  private warned = false;
  private readonly limits: LoopLimits;
  private readonly unattended: boolean;

  constructor(limits: LoopLimits, unattended: boolean) {
    this.limits = limits;
    this.unattended = unattended;
  }

  see(name: string, summary: string, inputKey?: string): LoopVerdict | null {
    if (this.limits.action === 'off' || ERZA_BROWSER_LOOK_TOOLS.includes(name.split(/__|\//).at(-1)!)) return null;
    this.recent.push(`${name}\u0000${inputKey ?? summary}`);
    if (this.recent.length > this.limits.window) this.recent.shift();
    const repeats = Math.max(this.same(), this.alternating());
    if (repeats >= this.limits.repeat * 2 && (this.limits.action === 'stop' || this.unattended)) {
      return { stop: true, text: `Stopped by ERZA: ${name} kept repeating (${repeats} times within the last ${this.recent.length} tool calls).` };
    }
    if (repeats >= this.limits.repeat && !this.warned) {
      this.warned = true;
      return { stop: false, text: `ERZA: ${name} was called ${repeats} times with the same input within the last ${this.recent.length} tool calls; it may be stuck.` };
    }
    return null;
  }

  private same(): number {
    const last = this.recent.at(-1);
    return this.recent.filter((k) => k === last).length;
  }

  // A, B, A, B ... counted as pairs at the end of the window.
  private alternating(): number {
    const n = this.recent.length;
    if (n < 4) return 0;
    const a = this.recent[n - 2];
    const b = this.recent[n - 1];
    if (a === b) return 0;
    let pairs = 0;
    for (let i = n - 2; i >= 0 && this.recent[i] === a && this.recent[i + 1] === b; i -= 2) pairs++;
    return pairs;
  }
}
