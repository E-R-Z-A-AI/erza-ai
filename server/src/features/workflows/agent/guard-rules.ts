import type { GuardRule } from '../../../../../contracts/workflow-agent.ts';
import { maskPersonal, textLabels } from '../../../shared/personal-labels.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import { hostOf } from '../../../shared/place.ts';

export interface RuleLimits { regexChars: number; textChars: number; schema?: (schema: object, text: string) => RuleOutcome }
export interface RuleOutcome { passed: boolean; detail: string; mask?: (text: string) => string }

const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/gi;
const NESTED_QUANTIFIER = /\([^)]*[+*|][^)]*\)[+*{]/;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const has = (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase());
// The bundled runner cannot import net-guard, so this keeps its rule reading: x.com and below, *.x.com only below.
const ruleMatches = (host: string, rule: string) => { const h = host.toLowerCase().replace(/\.+$/, ''); const r = rule.trim().toLowerCase().replace(/\.+$/, ''); return r.startsWith('*.') ? h.endsWith(r.slice(1)) : h === r || h.endsWith(`.${r}`); };
export const ok = (detail = ''): RuleOutcome => ({ passed: true, detail });
export const fail = (detail: string, mask?: RuleOutcome['mask']): RuleOutcome => ({ passed: false, detail, ...(mask ? { mask } : {}) });

// shortcut: a regex runs on the main thread, so it is bounded by pattern length, text length and a refusal of nested quantifiers rather than by a clock; move to a worker if users need unbounded patterns.
function regexRule(pattern: string, text: string, limits: RuleLimits): RuleOutcome {
  if (pattern.length > limits.regexChars) return fail(`The pattern is longer than the ${limits.regexChars} characters allowed (ACC_WORKFLOW_GUARD_REGEX_CHARS), so the text was not accepted.`);
  if (NESTED_QUANTIFIER.test(pattern)) return fail('The pattern repeats a repeated group, which can take very long; it was not run and the text was not accepted.');
  const re = new RegExp(pattern, 'giu');
  return re.test(text) ? fail(`The text matches /${pattern}/.`, (t) => t.replace(new RegExp(pattern, 'giu'), '•••')) : ok();
}

function urlRule(value: { allow?: string[]; deny?: string[] }, text: string): RuleOutcome {
  const bad = (text.match(URL_IN_TEXT) ?? []).filter((u) => {
    const host = hostOf(u);
    return !host || value.deny?.some((d) => ruleMatches(host, d)) || (value.allow && !value.allow.some((a) => ruleMatches(host, a)));
  });
  return bad.length ? fail(`The text links to ${[...new Set(bad.map((u) => hostOf(u) ?? u))].join(', ')}, which is not allowed.`, (t) => t.replace(URL_IN_TEXT, (u) => (bad.includes(u) ? '[link removed]' : u))) : ok();
}

function topicRule(value: { allow?: string[]; deny?: string[] }, text: string): RuleOutcome {
  const denied = value.deny?.find((w) => has(text, w));
  if (denied) return fail(`The text mentions "${denied}", which is not allowed.`);
  if (value.allow && !value.allow.some((w) => has(text, w))) return fail(`The text mentions none of the allowed topics: ${value.allow.slice(0, 5).join(', ')}.`);
  return ok();
}

// A rule fails closed: a text too long to read, or a pattern that cannot be run safely, is not accepted.
export function runRule(rule: GuardRule, text: string, limits: RuleLimits): RuleOutcome {
  if (text.length > limits.textChars) return fail(`The text is longer than the ${limits.textChars} characters a guard reads (ACC_WORKFLOW_GUARD_TEXT_CHARS), so it was not accepted.`);
  switch (rule.kind) {
    case 'pii': return textLabels(text).includes('personal') ? fail('The text holds an email address or phone number.', maskPersonal) : ok();
    case 'secrets': return redactSecrets(text).redacted > 0 ? fail('The text holds what looks like a key, token or password.', (t) => redactSecrets(t).text) : ok();
    case 'keywords': {
      const found = (rule.value as string[]).filter((w) => has(text, w));
      return found.length ? fail(`The text holds ${found.map((w) => `"${w}"`).join(', ')}.`, (t) => found.reduce((s, w) => s.replace(new RegExp(escape(w), 'gi'), '•••'), t)) : ok();
    }
    case 'regex': return regexRule(rule.value as string, text, limits);
    case 'topics': return topicRule(rule.value as { allow?: string[]; deny?: string[] }, text);
    case 'urls': return urlRule(rule.value as { allow?: string[]; deny?: string[] }, text);
    case 'schema': return limits.schema ? limits.schema(rule.value as object, text) : fail('A schema rule cannot be checked here, so the text was not accepted.');
  }
}
