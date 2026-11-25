import { describe, expect, it } from 'vitest';
import { WebhookConfig } from '../../server/src/features/workflows/nodes/trigger/webhook/spec.ts';
import { triggerNeed } from '../../server/src/features/workflows/triggers/trigger-need.ts';

describe('trigger.webhook config', () => {
  it('reads a saved { secret } config as a signed POST webhook that answers at once', () => {
    expect(WebhookConfig.parse({ secret: 'HOOK' })).toEqual({ mode: 'signed', secret: 'HOOK', methods: ['POST'], tokenIn: 'header', reply: 'accepted', exposure: 'local' });
  });

  it('refuses exposure with signed mode, service without a hook, tokenIn outside token mode, and a mode without its proof', () => {
    expect(WebhookConfig.safeParse({ secret: 'H', exposure: 'token' }).success).toBe(false);
    expect(WebhookConfig.safeParse({ mode: 'service', connection: 'c1' }).success).toBe(false);
    expect(WebhookConfig.safeParse({ secret: 'H', tokenIn: 'query' }).success).toBe(false);
    expect(WebhookConfig.safeParse({ mode: 'token' }).success).toBe(false);
    expect(WebhookConfig.safeParse({ mode: 'token', secret: 'H', tokenIn: 'query', exposure: 'token', methods: ['GET', 'POST'] }).success).toBe(true);
    expect(WebhookConfig.safeParse({ mode: 'service', connection: 'c1', hook: 'push' }).success).toBe(true);
  });

  it('refuses every webhook and form step with the reason its kind is refused in the project, and nothing else', () => {
    const parse = (c: unknown) => WebhookConfig.parse(c);
    const refused = (kind: string) => (kind === 'webhooks' ? 'Webhooks are off in this project.' : null);
    for (const c of [{ secret: 'H' }, { mode: 'token', secret: 'H' }, { secret: 'H', methods: ['GET'] }, { mode: 'service', connection: 'c', hook: 'push' }]) {
      expect(triggerNeed('trigger.webhook', parse(c), { refused, inputs: {} })).toMatch(/Webhooks are off in this project/);
      expect(triggerNeed('trigger.webhook', parse(c), { inputs: {} })).toBeNull();
    }
    expect(triggerNeed('webhook.respond', {}, { refused, inputs: {} })).toMatch(/Webhooks are off/);
    expect(triggerNeed('trigger.webhook', parse({ secret: 'H' }), { step: 'orders in', refused, inputs: {} })).toBe('Step "orders in" cannot run: Webhooks are off in this project.');
    expect(triggerNeed('webhook.respond', {}, { refused, inputs: {} })).not.toContain('webhook.respond');
    expect(triggerNeed('trigger.form', {}, { refused: (k) => (k === 'forms' ? 'Forms are switched off.' : null), inputs: {} })).toMatch(/Forms are switched off/);
    expect(triggerNeed('trigger.manual', {}, { refused: () => 'no', inputs: {} })).toBeNull();
  });
});
