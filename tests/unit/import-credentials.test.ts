import { describe, expect, it } from 'vitest';
import { needsOf } from '../../server/src/features/workflows/index.ts';
import { convert, nodeOf } from './import-support.ts';

const step = (name: string, type: string, parameters: Record<string, unknown>, credentials?: Record<string, unknown>) => ({ name, type, typeVersion: 1, position: [0, 0], parameters, ...(credentials ? { credentials } : {}) });

describe('logins in an imported workflow file', () => {
  const raw = {
    nodes: [
      step('Start', 'acme-nodes-base.manualTrigger', {}),
      step('Mail', 'acme-nodes-base.gmail', { resource: 'message', operation: 'send', sendTo: 'a@example.test', subject: 'Hi', message: 'Hello' }, { gmailOAuth2: { id: '4', name: 'Private mail of someone' } }),
      step('Call', 'acme-nodes-base.httpRequest', { url: 'https://api.example.test', authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' }, { httpHeaderAuth: { id: '5', name: 'Header key' } }),
      step('Ask', 'acme-nodes-chain.chainLlm', { text: 'Say hello' }),
      step('Model', 'acme-nodes-chain.lmChatOpenAi', { model: 'm' }, { openAiApi: { id: '6', name: 'Model key' } }),
    ],
    connections: {
      Start: { main: [[{ node: 'Mail', type: 'main', index: 0 }]] }, Mail: { main: [[{ node: 'Call', type: 'main', index: 0 }]] }, Call: { main: [[{ node: 'Ask', type: 'main', index: 0 }]] },
      Model: { ai_languageModel: [[{ node: 'Ask', type: 'ai_languageModel', index: 0 }]] },
    },
  };
  const { definition, report } = convert(raw);
  const needs = needsOf(definition);

  it('a service login becomes a connection need', () => {
    expect(nodeOf(definition, 'Mail').config).toMatchObject({ connection: '{{connection:gmail}}', service: 'gmail', action: 'send-email', input: { to: 'a@example.test', subject: 'Hi', body: 'Hello' } });
    expect(needs).toContainEqual(expect.objectContaining({ kind: 'connection', service: 'gmail', nodeId: 'Mail' }));
  });

  it('an HTTP header login becomes a secret need named IMPORT_*', () => {
    expect(nodeOf(definition, 'Call').config).toMatchObject({ headers: { Authorization: '{{secret.IMPORT_HTTP_HEADER_AUTH_CALL}}' } });
    expect(needs).toContainEqual(expect.objectContaining({ kind: 'secret', service: 'IMPORT_HTTP_HEADER_AUTH_CALL', nodeId: 'Call' }));
  });

  it('a model login becomes a profile need', () => {
    expect(needs).toContainEqual(expect.objectContaining({ kind: 'profile', nodeId: 'Ask' }));
  });

  it('never keeps a credential id or its name', () => {
    const text = JSON.stringify({ definition, report });
    expect(text).not.toContain('Private mail of someone');
    expect(text).not.toContain('Header key');
    expect(text).not.toContain('"4"');
  });
});
