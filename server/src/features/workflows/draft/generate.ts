import type { ChatMessage, ChatService } from '../../models/index.ts';
import type { ExpressionLanguage } from '../expression/port.ts';
import { validateWorkflow } from '../validate.ts';
import { draftSystem, draftUser, fixUser } from './prompt.ts';

export interface DraftSettings { attempts: number; timeoutMs: number; maxTokens: number; schemaDepth: number }
export interface Drafted { definition: unknown; explanation: string; attempts: number; calls: number; promptChars: number; replyChars: number }

const isPlaceholderNeed = (message: string) => message.startsWith('needs:');
const chars = (m: ChatMessage[]) => m.reduce((n, x) => n + x.content.length, 0);

function parse(reply: string): { definition: unknown; explanation: string } | null {
  // An open-ended definition cannot be sent as a strict JSON schema, so the reply is read leniently: fences and talk around the object are dropped.
  const text = reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1);
  try {
    const raw = JSON.parse(text) as { definition?: unknown; explanation?: unknown };
    if (!raw || typeof raw !== 'object' || !raw.definition || typeof raw.definition !== 'object') return null;
    return { definition: raw.definition, explanation: typeof raw.explanation === 'string' ? raw.explanation.trim() : '' };
  } catch { return null; }
}

// The model proposes, the validator decides: issues go back to the model until none are left or the attempts run out; the last proposal is kept either way.
export async function draftWorkflow(chat: ChatService, lang: ExpressionLanguage, request: string, s: DraftSettings): Promise<Drafted | null> {
  const messages: ChatMessage[] = [{ role: 'system', content: draftSystem(s.schemaDepth) }, { role: 'user', content: draftUser(request) }];
  const out: Drafted = { definition: null, explanation: '', attempts: 0, calls: 0, promptChars: 0, replyChars: 0 };
  for (let attempt = 1; attempt <= s.attempts; attempt++) {
    out.promptChars += chars(messages);
    out.calls++;
    out.attempts = attempt;
    const reply = await chat.complete(messages, { maxTokens: s.maxTokens, signal: AbortSignal.timeout(s.timeoutMs) });
    out.replyChars += reply.length;
    const got = parse(reply);
    const problems = got
      ? validateWorkflow(got.definition, lang).issues.filter((i) => i.level === 'error' && !isPlaceholderNeed(i.message)).map((i) => `${i.nodeId ? `${i.nodeId}: ` : ''}${i.message} (${i.pointer})`)
      : ['The reply was not a JSON object with a "definition" object.'];
    if (got) { out.definition = got.definition; out.explanation = got.explanation; }
    if (!problems.length) return out;
    messages.push({ role: 'assistant', content: reply }, { role: 'user', content: fixUser(problems.slice(0, 30)) });
  }
  return out.definition ? out : null;
}
