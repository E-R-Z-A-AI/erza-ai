import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../../store.ts';

// The first start keeps the bot's id; a token of another bot is refused, so one client's instance never answers on another's bot.
export function pinBot(stateDir: string, botId: number, allowChange: boolean): boolean {
  const dir = path.join(stateDir, 'telegram');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'bot.json');
  let pinned: number | null = null;
  try { pinned = (JSON.parse(fs.readFileSync(file, 'utf8')) as { botId: number }).botId; } catch { /* first start */ }
  if (pinned !== null && pinned !== botId && !allowChange) return false;
  if (pinned !== botId) replaceFile(file, JSON.stringify({ botId }));
  return true;
}
