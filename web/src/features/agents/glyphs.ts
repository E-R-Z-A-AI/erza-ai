import { Asterisk, Bot, Cloud, Code, Server, SquareSlash, SquareTerminal, type LucideIcon } from 'lucide-react';

const BY_RUNTIME: Record<string, LucideIcon> = { claude: Asterisk, codex: Code, grok: SquareSlash, acp: SquareTerminal };

export const runtimeGlyph = (runtime: string): LucideIcon => BY_RUNTIME[runtime] ?? Bot;
export const LOCAL_GLYPH = Server;
export const ONLINE_GLYPH = Cloud;
export const PROGRAM_GLYPH = SquareTerminal;
