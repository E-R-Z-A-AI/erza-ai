const CHAT_STARTS: Record<string, string> = { 'trigger.chat': 'a chat message', 'trigger.webhook': 'a signed webhook' };

// A reply needs someone to talk to: the workflow must start from a chat message or a webhook, and a webhook chat signs its messages with a secret.
export function chatNeed(type: string, config: unknown, startType: string | undefined): string | null {
  if (type !== 'chat.reply' && type !== 'chat.reply_wait') return null;
  if (!startType || !(startType in CHAT_STARTS)) {
    return `A reply talks to a person in a conversation, so this workflow must start from ${Object.values(CHAT_STARTS).join(' or ')}; it starts from ${startType ?? 'nothing'}. Change the start step.`;
  }
  if (type === 'chat.reply_wait' && startType === 'trigger.webhook' && !(config as { secret?: string }).secret) {
    return 'A webhook chat needs a secret: the caller signs each message to this step with it. Name a secret in the vault.';
  }
  return null;
}
