import type { BrowserController } from '../../../../contracts/browser.ts';
import { HttpError } from '../../shared/http.ts';

export type ControlAction = 'take' | 'return' | 'pause' | 'resume';

const FROM: Record<ControlAction, { from: readonly BrowserController[]; to: BrowserController }> = {
  take: { from: ['agent', 'paused'], to: 'person' },
  return: { from: ['person'], to: 'agent' },
  pause: { from: ['agent'], to: 'paused' },
  resume: { from: ['paused'], to: 'agent' },
};

// Who drives the browser now. epoch grows on every change, so a request made before a change is refused after it.
export class Controller {
  controller: BrowserController;
  epoch = 0;

  constructor(start: BrowserController) { this.controller = start; }

  change(action: ControlAction, seen: number): BrowserController {
    this.current(seen);
    const step = FROM[action];
    if (!step.from.includes(this.controller)) throw new HttpError(`The browser is ${this.controller === 'person' ? 'with the person' : this.controller === 'paused' ? 'paused' : 'with the agent'}, so it cannot ${action} now.`, 409);
    const before = this.controller;
    this.controller = step.to;
    this.epoch++;
    return before;
  }

  current(seen: number): void {
    if (seen !== this.epoch) throw new HttpError('The browser changed hands since this page last looked; read its state again.', 409);
  }

  agentMayAct(): string | null {
    if (this.controller === 'person') return 'A person is using the browser now. Wait until they hand it back, then take a new snapshot.';
    if (this.controller === 'paused') return 'The person paused the browser. Wait until they resume it.';
    return null;
  }
}
