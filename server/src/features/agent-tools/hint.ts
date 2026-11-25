import type { Config } from '../../shared/config.ts';

// A hint is "tool: sentence|tool: sentence"; a sentence is given only while its tool is not denied for the project.
export function toolHint(config: Config, kind: 'software' | 'general', rules: Record<string, 'allow' | 'deny'> = {}): string {
  const text = kind === 'software' ? config.contextToolHint : config.contextToolHintGeneral;
  return text.split('|').flatMap((clause) => {
    const at = clause.indexOf(':');
    const tool = clause.slice(0, at).trim();
    return at > 0 && rules[tool] !== 'deny' ? [clause.slice(at + 1).trim()] : [];
  }).join(' ');
}
