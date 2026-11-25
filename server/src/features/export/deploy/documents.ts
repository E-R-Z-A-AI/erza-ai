import { RUNNER_CHAT_SETTINGS } from '../../workflows/index.ts';
import type { EnvSchema } from '../env-schema.ts';

export function dataFlows(schema: EnvSchema, hasPack: boolean): string {
  const S = RUNNER_CHAT_SETTINGS;
  return `# Data flows

What this delivery processes, where it goes and what it stores.

## Processed

- Messages that visitors type, and the passages ${hasPack ? 'of the knowledge pack ' : ''}that answer them, are sent to the model provider named below to produce each answer.
- Text that looks like a key, token or password is masked before it reaches the model and before a reply is sent.

## Outside hosts

${schema.egressHosts.length ? schema.egressHosts.map((h) => `- ${h}`).join('\n') : '- None. The runner makes no outbound call.'}

The runner calls no other host. Models: ${schema.models.length ? schema.models.map((m) => `${m.model} at ${m.provider}`).join(', ') : 'none'}. The place of the model provider's servers is your choice and your contract.

## Stored, in the state folder

- One record per conversation: its messages and any ratings. Kept ${S.RUNNER_CONVERSATION_RETENTION_DAYS.fallback} days after it ends by default (\`RUNNER_CONVERSATION_RETENTION_DAYS\`; 0 deletes it at its end).
- Daily counts of conversations, messages and tokens. They hold no text, id or address.
- The release last served.

## Not stored

- No message text, key, token or address appears in the logs (\`RUNNER_LOG_CONTENT\` is false by default).
- A conversation is deleted by id through the admin listener (\`DELETE /admin/conversations/:id\`).
`;
}

export const licenseText = (custom: string | null): string => custom?.trim() ? `${custom.trim()}\n` : '# Licence\n\nThe terms of use of this delivery are set by the contract between the supplier and the client. This notice grants nothing beyond it.\n';
