import { flag, int } from './parse.ts';

export interface OwnerChatConfig {
  ownerChatOn: boolean;
  ownerChatMessageChars: number;
  ownerChatReplyChars: number;
  ownerChatPerMin: number;
  ownerChatBurst: number;
  ownerChatPerDay: number;
  ownerChatMaxAgeMs: number;
  ownerChatTimeoutMs: number;
}

export function ownerChatConfig(env: NodeJS.ProcessEnv): OwnerChatConfig {
  return {
    ownerChatOn: flag(env, 'ACC_OWNER_CHAT', false),
    ownerChatMessageChars: int(env, 'ACC_OWNER_CHAT_MESSAGE_CHARS', 1000, 10),
    ownerChatReplyChars: int(env, 'ACC_OWNER_CHAT_REPLY_CHARS', 1500, 100),
    ownerChatPerMin: int(env, 'ACC_OWNER_CHAT_PER_MIN', 6),
    ownerChatBurst: int(env, 'ACC_OWNER_CHAT_BURST', 3),
    ownerChatPerDay: int(env, 'ACC_OWNER_CHAT_PER_DAY', 200),
    ownerChatMaxAgeMs: int(env, 'ACC_OWNER_CHAT_MAX_AGE_MS', 600_000, 1000),
    ownerChatTimeoutMs: int(env, 'ACC_OWNER_CHAT_TIMEOUT_MS', 120_000, 1000),
  };
}
