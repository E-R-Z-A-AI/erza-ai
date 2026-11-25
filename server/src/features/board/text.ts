import type { BoardConfig } from '../../shared/config/board.ts';

// A saved item was one block of text; the card keeps its first line-length as the title and the rest as the description.
export function splitText(text: string, cfg: Pick<BoardConfig, 'boardTitleChars' | 'boardDescriptionChars'>): { title: string; description: string } {
  const whole = text || '(untitled)';
  const title = whole.slice(0, cfg.boardTitleChars);
  return { title, description: whole.slice(title.length).slice(0, cfg.boardDescriptionChars) };
}
