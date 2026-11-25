import type { MyRule } from './routing.ts';

export interface RuleNames { agent: (id: string) => string; persona: (id: string) => string }

// The rule in plain words; saved as its name, so Why can quote it.
export function describeRule({ when, then }: Pick<MyRule, 'when' | 'then'>, names: RuleNames): string {
  const what = [
    when.kinds?.length ? `${when.kinds.join(' or ')} work` : 'any work',
    when.sizes?.length ? `of size ${when.sizes.join(' or ')}` : '',
    when.domain?.length ? `in ${when.domain.join(' or ')}` : '',
    when.words?.length ? `that says ${when.words.map((w) => `"${w}"`).join(' or ')}` : '',
  ].filter(Boolean).join(' ');
  const use = then.tier ? `${then.tier} tier` : then.agent ? names.agent(then.agent) : then.persona ? `the persona ${names.persona(then.persona)}` : 'nothing';
  return `${what.charAt(0).toUpperCase()}${what.slice(1)}: use ${use}`;
}
