import { codeFlag, decodedCommand, isCodeRunner, readsStdin, upstream, type Segment } from './command-segments.ts';
import type { Rule } from './danger-rules.ts';

const EVAL_VALUE = /^--(?:eval|print)=(.*)$/s;

// The code a program is handed on its command line, from a heredoc or in base64, as text.
export function inlineCode(s: Segment): string[] {
  const code: string[] = [];
  const encoded = decodedCommand(s.args);
  if (encoded) code.push(encoded);
  if (!isCodeRunner(s.cmd)) return code;
  s.args.forEach((a, i) => {
    const value = EVAL_VALUE.exec(a)?.[1];
    if (value !== undefined) code.push(value);
    else if (codeFlag(a) || (s.cmd === 'deno' && i === 0 && a === 'eval')) code.push(s.args[i + 1] ?? '');
  });
  if (readsStdin(s)) for (const u of upstream(s)) code.push(...u.stdin);
  return code;
}

export const literals = (code: string): string[] => [
  ...[...code.matchAll(/(["'`])((?:(?!\1).)+)\1/gs)].map((m) => m[2]),
  ...code.split(/[\s'"`()[\]{},;=+]+/),
].filter((t) => t.length > 1);

export const INLINE_RULES: Rule[] = [
  { reason: "reaches ERZA's own bridge, token or data folder in inline code", refuse: true, segment: (s, _all, check) => !!check.own && inlineCode(s).some((c) => check.own!.some((p) => p.test(c))) },
  { reason: 'inline code names a protected place', segment: (s, _all, check) => !!check.protects && inlineCode(s).some((c) => literals(c).some(check.protects!)) },
];
