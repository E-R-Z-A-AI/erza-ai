import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { fakeTelegram, type FakeTelegram, type TelegramCall } from '../helpers/fake-telegram.ts';
import { templateDefinition } from './chat-world.ts';
import { bareEnv, clean, serveRunner, type Serving } from './export-world.ts';
import { tempDir } from './fixture.ts';

export const BOT_TOKEN = '777:fake-bot-token-marker-0123456789';
let nextId = 1000;

export const until = async (check: () => boolean, ms = 30_000, what = 'the condition'): Promise<void> => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

export const privateText = (chatId: number, text: string, from: Record<string, unknown> = {}) => ({ message: { message_id: ++nextId, date: Math.floor(Date.now() / 1000), text, chat: { id: chatId, type: 'private' }, from: { id: chatId, first_name: 'Visitor', ...from } } });
export const media = (chatId: number, kind: string) => ({ message: { message_id: ++nextId, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: 'private' }, from: { id: chatId, first_name: 'Visitor' }, [kind]: kind === 'photo' ? [{ file_id: 'f1' }] : { file_id: 'f1' } } });
export const groupText = (chatId: number, from: number, text: string, replyTo?: number) => ({ message: { message_id: ++nextId, date: Math.floor(Date.now() / 1000), text, chat: { id: chatId, type: 'supergroup' }, from: { id: from, first_name: `Staff${from}` }, ...(replyTo ? { reply_to_message: { message_id: replyTo } } : {}) } });
export const tap = (chatId: number, from: number, data: string, messageId = 1) => ({ callback_query: { id: `cb${++nextId}`, data, from: { id: from, first_name: `Staff${from}` }, message: { message_id: messageId, chat: { id: chatId } } } });

export const sentTo = (tg: FakeTelegram, chatId: number): string[] => tg.of('sendMessage').filter((c) => c.body.chat_id === chatId).map((c) => String(c.body.text));

export async function telegramFake(): Promise<{ tg: FakeTelegram; url: string }> {
  const tg = fakeTelegram();
  for (const m of ['sendChatAction', 'leaveChat', 'editMessageReplyMarkup']) tg.script(m, () => ({ body: { ok: true, result: true } }));
  let sent = 5000;
  tg.script('sendMessage', (call) => { const id = ++sent; (call as TelegramCall & { messageId?: number }).messageId = id; return { body: { ok: true, result: { message_id: id } } }; });
  return { tg, url: await tg.listen() };
}

// A delivered chatbot that answers on the fake Bot API: polls fast and paces nothing, so a test reads its replies at once.
export async function serveTelegram(exported: { path: string; publicKey: string }, url: string, env: Record<string, string> = {}, args: string[] = []): Promise<{ server: Serving; dir: string; state: string }> {
  const dir = clean(exported.path);
  const state = env.RUNNER_STATE_DIR ?? tempDir('tg-state');
  const server = await serveRunner(dir, bareEnv({
    FAKE_KEY: 'fake-chat-key-0123456789', RUNNER_TRUSTED_KEYS: exported.publicKey, RUNNER_DEPLOYMENT: 'acme', RUNNER_HTTP_TOKEN: 'server-token-0123456789',
    RUNNER_STATE_DIR: state, RUNNER_TELEGRAM_BOT_TOKEN: BOT_TOKEN, RUNNER_TELEGRAM_API_URL: url, RUNNER_EGRESS_EXTRA_HOSTS: '127.0.0.1',
    RUNNER_TELEGRAM_POLL_SECONDS: '0', RUNNER_TELEGRAM_POLL_PAUSE_MS: '30', RUNNER_TELEGRAM_CHAT_GAP_MS: '0', RUNNER_TELEGRAM_NOTICE_GAP_MS: '0', RUNNER_SWEEP_MS: '200',
    ...env,
  }), args);
  return { server, dir, state };
}

// The chatbot template with /human wired to a handoff, and every exit back to the bot through a fixed line.
export function handoffDefinition(): WorkflowDefinition {
  const def = templateDefinition();
  return {
    ...def,
    nodes: [...def.nodes, { id: 'human', type: 'chat.handoff', config: { history: 'chat' } }, { id: 'again', type: 'chat.reply_wait', config: { message: 'Back with the assistant. Ask me anything.', history: 'chat', output: 'question' } }],
    edges: [
      ...def.edges, { from: 'talk', fromPort: 'human', to: 'human', toPort: 'in' }, ...['back', 'timeout', 'unavailable'].map((p) => ({ from: 'human', fromPort: p, to: 'again', toPort: 'in' })),
      { from: 'again', fromPort: 'next', to: 'turns', toPort: 'again' }, { from: 'again', fromPort: 'timeout', to: 'end', toPort: 'in' },
    ],
  };
}

export const messageIdOf = (call: TelegramCall): number => (call as TelegramCall & { messageId: number }).messageId;
