import type { ConformanceSample } from '../../module.ts';
import { anything, cel, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'reply', type: 'webhook.respond', config: { status: 201, body: cel('{"ok": true}'), output: 'webhook_reply' } }, { webhook_reply: anything }),
  input: {}, expect: { status: 'finished', state: { webhook_reply: { status: 201, contentType: 'json', body: { ok: true } } } },
};
