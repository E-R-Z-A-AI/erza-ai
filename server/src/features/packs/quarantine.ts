import type { Config } from '../../shared/config.ts';
import { scanText } from '../../shared/scan.ts';

const BLOCKING = new Set(['steering', 'tags', 'bidi']);

export function quarantineReason(config: Config, text: string): string | null {
  const hit = scanText(text, config).find((f) => BLOCKING.has(f.kind));
  return hit ? `${hit.reason} (line ${hit.line})` : null;
}
