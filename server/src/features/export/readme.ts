import { RUNNER_CHAT_SETTINGS, RUNNER_LIMITS, RUNNER_TELEGRAM_SETTINGS } from '../workflows/index.ts';
import { TELEGRAM_TOKEN } from './channels/telegram.ts';
import type { EnvSchema } from './env-schema.ts';

const settings = (table: Record<string, { fallback: string | number; about: string }>): string => Object.entries(table).map(([name, l]) => `- \`${name}\` (default ${l.fallback === '' ? 'empty' : l.fallback}): ${l.about}.`).join('\n');

// telegram: the bundle answers on the client's bot; handoff: it can hand a visitor to staff.
const telegramSection = (handoff: boolean): string => `
## Telegram

This bundle also answers on your own Telegram bot. The runner asks Telegram for new messages, so it needs no public address, port or certificate.

1. In Telegram, open @BotFather and send \`/newbot\`. Give it a name and a username, then set its picture and description. Your company owns the bot and can replace its token at any time with \`/token\`.
2. Set a privacy policy for the bot in BotFather; without one, Telegram's standard bot policy applies.
3. Put the token in the environment as \`${TELEGRAM_TOKEN}\` (or a file named by \`${TELEGRAM_TOKEN}_FILE\`). It is a secret: never put it in the bundle, a chat or a ticket. Give this bot to this one server only; a second program reading the same token shows as \`telegram conflict\` in \`/readyz\`.
4. Start \`serve\`. The first start pins the bot's id; a token of another bot is refused until you start once with \`--allow-bot-change\`.
${handoff ? `
Handing a visitor to a person of your staff:

5. Create a private Telegram group for your staff and add the bot to it. Keep the bot an ordinary member, not an admin, and leave its group privacy on.
6. On this server, ask the admin listener (\`RUNNER_ADMIN_HOST\` and \`RUNNER_ADMIN_PORT\`) for a one-time code: \`curl -X POST -H "Authorization: Bearer $RUNNER_ADMIN_TOKEN" http://${RUNNER_CHAT_SETTINGS.RUNNER_ADMIN_HOST.fallback}:${RUNNER_CHAT_SETTINGS.RUNNER_ADMIN_PORT.fallback}/admin/telegram/staff-pairing\`. In the group, send \`/pair <code>\`. The code works once, expires, and is cancelled after too many wrong tries.
7. In BotFather, send \`/setjoingroups\` and turn groups off, so nobody can add the bot to another group.
8. To limit staff to some members of the group, list their Telegram user ids in \`RUNNER_TELEGRAM_STAFF_IDS\`.
9. \`DELETE /admin/telegram/staff\` on the admin listener unpairs the group, ends open handoffs and makes the bot leave it.
` : ''}
${settings(RUNNER_TELEGRAM_SETTINGS)}
`;

export function readme(schema: EnvSchema, hash: string, chat = false, telegram: { handoff: boolean } | null = null): string {
  const names = [...schema.env.map((e) => e.name), ...schema.secrets.map((s) => s.name)];
  return `# Exported workflow ${hash.slice(0, 12)}

A self-contained copy of one published workflow version. It runs with Node 22.18 or newer and needs no install: the runner has no dependencies.

## Check who made it

\`manifest.json\` lists every file with its hash, and \`manifest.sig\` is the supplier's signature over it. The supplier gives you the public key by a separate channel. Set it as \`RUNNER_TRUSTED_KEYS\` (several keys are separated by commas) and the name of this deployment as \`RUNNER_DEPLOYMENT\`, then run \`node runner/standalone/main.ts verify\`. It names the first file that was changed, a signer you do not trust, or a bundle made for another deployment. \`serve\` refuses to start unless both settings are present and the bundle verifies. \`run\` and \`evals\` always check the hashes, and the signature when \`RUNNER_TRUSTED_KEYS\` is set.

A bundle with a lower release than the one this state folder last served starts only with \`--allow-downgrade\`.

## Run it

1. Copy \`.env.example\` to \`.env\` and fill in the values${names.length ? `: ${names.join(', ')}` : ' (none are needed)'}.
2. Put the input in \`input.json\`, then run \`node runner/standalone/main.ts run --input input.json\`.
3. A run that stops at an approval prints its run id. Continue it with \`node runner/standalone/main.ts run --resume <runId> --decision approve\` (or \`reject\`, or text for an answer).

To serve it over HTTP: \`node runner/standalone/main.ts serve\`, then \`POST /run\` with \`{ "input": {...} }\` (or \`{ "runId": "...", "resume": { "decision": "approve" } }\`) and an \`Idempotency-Key\` header; the answer is a stream of server-sent events. Set \`RUNNER_HTTP_TOKEN\` to require a bearer token. It listens on 127.0.0.1 unless \`RUNNER_HOST\` says otherwise. \`GET /health\` and \`GET /healthz\` answer ok without a token; \`GET /readyz\` answers 200 only when the bundle verified, every required value is set, the state folder is writable and the knowledge loaded, and lists the reasons when it does not. \`node runner/standalone/main.ts health\` asks \`/readyz\` and exits to match.
${chat ? `
## Chat

\`POST /chat\` with \`{ "message": "...", "conversationId": "..." }\` and a bearer token (\`RUNNER_HTTP_TOKEN\`, or a session token from \`POST /session\` for a browser on an allowed origin) starts or continues a conversation. Send \`Accept: text/event-stream\` for a stream. Conversations are kept as files in the state folder. \`RUNNER_SESSION_SECRET\` signs session tokens. The admin routes (\`/admin/usage\`, \`/admin/conversations\`) are on a separate listener and answer 404 until \`RUNNER_ADMIN_TOKEN\` is set; serve refuses to start when it is shorter than \`RUNNER_ADMIN_TOKEN_MIN\` characters. Everything in the knowledge pack can be read out by anyone who can reach the chat.
` : ''}${telegram ? telegramSection(telegram.handoff) : ''}
The server limits what a caller can do. Set these in \`.env\` to change them:

${settings(RUNNER_LIMITS)}
${settings(RUNNER_CHAT_SETTINGS)}

## What it needs

${schema.models.length ? schema.models.map((m) => `- Step \`${m.stepId}\` calls model \`${m.model}\` at ${m.provider}.`).join('\n') : '- No model steps.'}
${schema.runtimes.length ? schema.runtimes.map((r) => `- Step \`${r.stepId}\` needs the runtime \`${r.runtime}\` on this machine's PATH. The runner refuses to start without it.`).join('\n') : '- No runtime steps.'}
${schema.egressHosts.length ? `- Network: ${schema.egressHosts.join(', ')}. The runner calls no other host, and refuses a redirect to one.` : '- No network access is needed. The runner makes no outbound call.'}

The full list is in \`env.schema.json\`. \`DATA-FLOWS.md\` says what is processed and stored.

## Checks

\`node runner/standalone/main.ts evals\` runs \`evals/dataset.json\` and exits non-zero when a case fails.
`;
}
