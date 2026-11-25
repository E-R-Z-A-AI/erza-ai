import type { Subscribers } from './subscribers.ts';

export interface ServiceEvent { connectionId: string; trigger: string; key: string; payload: unknown }

// A delivery or a polled item starts one run per published workflow listening for that trigger on that connection, once per key.
export class ServiceTriggers {
  private readonly subscribers: Subscribers;
  constructor(subscribers: Subscribers) { this.subscribers = subscribers; }

  private async listeners(connectionId: string, trigger: string) {
    return (await this.subscribers.of('trigger.service')).filter((s) => s.config.connection === connectionId && s.config.trigger === trigger);
  }

  async listening(connectionId: string, trigger: string): Promise<boolean> { return (await this.listeners(connectionId, trigger)).length > 0; }

  async deliver(e: ServiceEvent): Promise<number> {
    let started = 0;
    for (const s of await this.listeners(e.connectionId, e.trigger)) {
      const run = await this.subscribers.start(s.workflowId, { body: e.payload }, `service:${e.trigger}`, `service:${s.workflowId}:${e.connectionId}:${e.trigger}:${e.key}`);
      if (run) started += 1;
    }
    return started;
  }
}
