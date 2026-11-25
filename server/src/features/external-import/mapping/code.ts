import { NotMapped, param, type NodeMapping, type TranslateContext } from './types.ts';

// What imported code reaches for that the sandbox does not grant; listed in the report only, the sandbox decides what runs.
const REACHES: readonly [RegExp, string][] = [
  [/\brequire\s*\(/, 'require('], [/(^|[^\w.])import[\s(]/m, 'import'], [/\bprocess\./, 'process.'], [/\$http\b/, '$http'], [/\$helpers\.httpRequest\b/, '$helpers.httpRequest'],
  [/\bfetch\s*\(/, 'fetch('], [/\$env\b/, '$env'], [/\$getWorkflowStaticData\b/, '$getWorkflowStaticData'], [/\$execution\b/, '$execution'],
];

// Fixed by the importer, never built from the file's text: it gives the code the item helpers it expects and unwraps what it returns.
function prelude(inputPath: readonly string[] | null, names: Record<string, readonly string[]>): string {
  return [
    'const __list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map((json) => ({ json }));',
    'const __read = (path) => __list(path === null ? undefined : path.reduce((v, k) => (v === undefined || v === null ? v : v[k]), inputs));',
    'const __reader = (list) => ({ all: () => list, first: () => list[0], last: () => list[list.length - 1], item: list[0] });',
    `const items = __read(${JSON.stringify(inputPath)});`,
    'const $input = __reader(items);',
    'const $json = items.length ? items[0].json : {};',
    `const __names = ${JSON.stringify(names)};`,
    'const $ = (name) => __reader(__read(Object.hasOwn(__names, name) ? __names[name] : null));',
    'const __result = await (async () => {',
  ].join('\n');
}
const EPILOGUE = [
  '})();',
  'const __plain = (x) => (x && typeof x === "object" && "json" in x ? x.json : x);',
  'const __out = Array.isArray(__result) ? __result.map(__plain) : __plain(__result);',
  'return Array.isArray(__out) && __out.length === 1 ? __out[0] : __out;',
].join('\n');

function translate(n: { name: string; parameters: Record<string, unknown> }, cx: TranslateContext, legacy: boolean) {
  const p = n.parameters;
  const python = String(param(p, 'language') ?? '').startsWith('python');
  const user = String((python ? param(p, 'pythonCode') : param(p, 'jsCode|functionCode')) ?? '');
  if (!user.trim()) throw new NotMapped('it holds no code');
  const notes: string[] = [`it runs in the sandbox at level ${cx.codeLevel}, with no network, files or secrets granted`];
  for (const [re, what] of REACHES) if (re.test(user)) notes.push(`it uses ${what}; it needs a grant or a rewrite`);
  if (param(p, 'mode') === 'runOnceForEachItem' || legacy) notes.push('the other tool ran it once per item; here it runs once, with $json as the first item');
  if (python) notes.push('Python code is kept as it is; the sandbox does not run Python yet, so this step refuses when it runs');
  const names = Object.fromEntries([...cx.paths].filter(([name]) => user.includes(name)));
  const code = python ? user : `${prelude(cx.inputPath, names)}\n${user}\n${EPILOGUE}`;
  return {
    node: { type: 'code.run', config: { language: python ? 'python' : 'javascript', code, minLevel: cx.codeLevel, output: cx.key } },
    changed: true, notes,
    checklist: [`Read the code of "${cx.name}" before it runs; it runs in the sandbox with nothing granted, so grant only what it needs.`],
  };
}

export const CODE: readonly NodeMapping[] = [
  { sourceType: 'base.code', erza: 'code.run', requires: ['code.run'], produces: 'one', data: { root: 'state' }, lists: true, limits: ['JavaScript only; Python is kept but does not run yet'], translate: (n, cx) => translate(n, cx, false) },
  { sourceType: 'base.function', erza: 'code.run', requires: ['code.run'], produces: 'one', data: { root: 'state' }, lists: true, limits: ['JavaScript only'], translate: (n, cx) => translate(n, cx, false) },
  { sourceType: 'base.functionItem', erza: 'code.run', requires: ['code.run'], produces: 'one', data: { root: 'state' }, limits: ['it runs once, not once per item'], translate: (n, cx) => translate(n, cx, true) },
];
