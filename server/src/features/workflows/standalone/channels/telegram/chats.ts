import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../../store.ts';

export interface ChatLink { conversationId: string; lastAt: number; locale: string }

// A private chat's open conversation; no chat can name another's, because the id never comes from the text.
export class ChatLinks {
  private readonly file: string;
  private links: Record<string, ChatLink>;

  constructor(stateDir: string) {
    const dir = path.join(stateDir, 'telegram');
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'chats.json');
    try { this.links = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, ChatLink>; } catch { this.links = {}; }
  }

  get(chatId: number): ChatLink | null { return this.links[String(chatId)] ?? null; }

  set(chatId: number, link: ChatLink): void { this.links[String(chatId)] = link; this.save(); }

  drop(chatId: number): void { if (delete this.links[String(chatId)]) this.save(); }

  chatOf(conversationId: string): number | null {
    const hit = Object.entries(this.links).find(([, l]) => l.conversationId === conversationId);
    return hit ? Number(hit[0]) : null;
  }

  // An entry dies with its conversation.
  prune(exists: (conversationId: string) => boolean): void {
    let changed = false;
    for (const [k, l] of Object.entries(this.links)) if (l.conversationId && !exists(l.conversationId)) { delete this.links[k]; changed = true; }
    if (changed) this.save();
  }

  private save(): void { replaceFile(this.file, JSON.stringify(this.links)); }
}
