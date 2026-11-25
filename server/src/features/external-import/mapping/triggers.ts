import { importSecretName } from './credentials.ts';
import { listOf, NotMapped, param, type NodeMapping } from './types.ts';

const inputs = { root: 'inputs' } as const;
const TITLE_CHARS = 120;

export const TRIGGERS: readonly NodeMapping[] = [
  {
    sourceType: 'base.manualTrigger', erza: 'trigger.manual', requires: ['trigger.manual'], produces: 'one', data: inputs, limits: [],
    translate: () => ({ node: { type: 'trigger.manual', config: {} } }),
  },
  {
    sourceType: 'base.executeWorkflowTrigger', erza: 'trigger.manual', requires: ['trigger.manual'], produces: 'one', data: inputs, limits: ['it starts by hand or from a sub-workflow step'],
    translate: () => ({ node: { type: 'trigger.manual', config: {} }, changed: true, notes: ['it started when another workflow called it; here it starts by hand or from a sub-workflow step'] }),
  },
  ...['base.scheduleTrigger', 'base.cron'].map((sourceType): NodeMapping => ({
    sourceType, erza: 'trigger.schedule', requires: ['trigger.schedule'], produces: 'one', data: inputs, limits: ['the times are not kept in the step'],
    translate: (_n, cx) => ({ node: { type: 'trigger.schedule', config: {} }, changed: true, notes: ['its times are not kept: ERZA keeps schedules in Schedules'], checklist: [`Add a schedule for "${cx.name}" in Schedules with the "workflow" job.`] }),
  })),
  {
    sourceType: 'base.webhook', erza: 'trigger.webhook', requires: ['trigger.webhook'], produces: 'one', data: inputs, limits: ['signed POST calls only'],
    translate: (n, cx) => {
      const secret = importSecretName('hook', cx.id);
      const notes = ['it takes signed POST calls only; the caller signs each call with the secret'];
      const method = String(param(n.parameters, 'httpMethod') ?? 'GET').toUpperCase();
      if (method !== 'POST') notes.push(`it took ${method} calls; an import only makes a signed POST webhook`);
      if (param(n.parameters, 'path')) notes.push('its own address path is not kept; ERZA gives the webhook its address');
      if (param(n.parameters, 'responseMode') && param(n.parameters, 'responseMode') !== 'onReceived') notes.push('it answered the caller from a later step; ERZA answers that the call was accepted');
      return { node: { type: 'trigger.webhook', config: { mode: 'signed', secret } }, changed: true, notes, checklist: [`Put a webhook secret in the vault as ${secret} and give it to whoever calls "${cx.name}".`] };
    },
  },
  {
    sourceType: 'ai.chatTrigger', erza: 'trigger.chat', requires: ['trigger.chat'], produces: 'one', data: { root: 'inputs', alias: { chatInput: 'message' } }, limits: ['the reply is what the last answering step keeps'],
    translate: (_n, cx) => {
      if (!cx.answerKey) throw new NotMapped('no step after it answers, so there is no reply to send back');
      return { node: { type: 'trigger.chat', config: { reply: cx.answerKey } } };
    },
  },
  {
    sourceType: 'base.formTrigger', erza: 'trigger.form', requires: ['trigger.form'], produces: 'one', data: { root: 'inputs', result: 'body' }, limits: ['text fields only; ERZA builds the form from the inputs'],
    translate: (n, cx) => {
      const fields = listOf(param(n.parameters, 'formFields.values'));
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const f of fields) {
        const label = typeof f.fieldLabel === 'string' ? f.fieldLabel.trim() : '';
        if (!label) continue;
        properties[label] = { type: f.fieldType === 'number' ? 'number' : 'string', title: label };
        if (f.requiredField === true) required.push(label);
      }
      const title = String(param(n.parameters, 'formTitle') ?? cx.name).slice(0, TITLE_CHARS) || 'Form';
      return {
        node: { type: 'trigger.form', config: { title } }, changed: true, inputs: { type: 'object', properties, ...(required.length ? { required } : {}) },
        notes: ['its fields became the workflow inputs, all as text or numbers; the form stays on this computer until you choose token access'],
      };
    },
  },
  {
    sourceType: 'base.respondToWebhook', erza: 'webhook.respond', requires: ['webhook.respond'], produces: 'none', data: 'passes', limits: ['JSON or text bodies only, no headers'],
    translate: (n, cx) => {
      const p = n.parameters;
      const kind = String(param(p, 'respondWith') ?? 'firstIncomingItem');
      const status = Number(param(p, 'options.responseCode') ?? 200);
      const body = kind === 'json' ? cx.expression(param(p, 'responseBody') ?? '{}', 'responseBody') : kind === 'text' ? cx.text(param(p, 'responseBody') ?? '', 'responseBody') : { lang: 'cel' as const, src: cx.input() };
      const notes = ['ERZA replies only to a webhook that waits for the reply; switch that on in the webhook step', ...(param(p, 'options.responseHeaders') ? ['its reply headers are not sent'] : [])];
      return { node: { type: 'webhook.respond', config: { status, contentType: kind === 'text' ? 'text' : 'json', body, output: cx.key } }, changed: true, notes };
    },
  },
];
