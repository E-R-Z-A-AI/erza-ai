import type { TransformMode } from './spec.ts';

// Field names are validated and backtick-quoted; values go through JSON.stringify: data never becomes source.
const path = (field: string) => field.split('.').map((p) => `\`${p}\``).join('.');
const last = (field: string) => field.split('.').at(-1)!;
const lit = (v: unknown) => JSON.stringify(v ?? null);
const OPS: Record<string, string> = { eq: '=', ne: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' };

type Mode<K extends TransformMode['mode']> = Extract<TransformMode, { mode: K }>;

const filter = (m: Mode<'filter'>) => `$[${m.where.map((w) => {
  if (w.op === 'exists') return `$exists(${path(w.field)})`;
  if (w.op === 'missing') return `$not($exists(${path(w.field)}))`;
  if (w.op === 'contains') return `$contains($string(${path(w.field)}), ${lit(String(w.value ?? ''))})`;
  return `${path(w.field)} ${OPS[w.op]} ${lit(w.value)}`;
}).join(m.match === 'any' ? ' or ' : ' and ')}]`;

const AGGREGATE: Record<string, (f: string) => string> = {
  count: () => '$count($)', sum: (f) => `$sum($.${f})`, average: (f) => `$average($.${f})`, min: (f) => `$min($.${f})`, max: (f) => `$max($.${f})`,
  first: (f) => `$[0].${f}`, last: (f) => `$[-1].${f}`,
};

export function sourceOf(m: TransformMode): string {
  switch (m.mode) {
    case 'jsonata': return m.source.src;
    case 'filter': return filter(m);
    case 'sort': return `$^(${m.by.map((b) => `${b.order === 'desc' ? '>' : '<'}${path(b.field)}`).join(', ')})`;
    case 'limit': return m.from === 'end' ? `$reverse($reverse($)[[0..${m.count - 1}]])` : `$[[0..${m.count - 1}]]`;
    case 'dedupe': return m.by ? `$reduce($, function($acc, $x) { $x.${path(m.by)} in $acc.${path(m.by)} ? $acc : $append($acc, [$x]) }, [])` : '$distinct($)';
    case 'group': {
      const values = m.aggregates.map((a) => `${lit(a.as)}: ${AGGREGATE[a.fn](a.field ? path(a.field) : '``')}`).join(', ');
      return `$each($\${ $string(${path(m.by)}): { ${values} } }, function($v, $k) { $merge([{ ${lit(last(m.by))}: $k }, $v]) })`;
    }
    case 'split': return `$.($r := $; $r.${path(m.field)}.($e := $; $merge([$r ~> $sift(function($v, $k) { $k != ${lit(last(m.field))} }), { ${lit(last(m.field))}: $e }])))`;
    case 'merge': {
      const pick = `( $l := $; $merge([$l, $$.right[${path(m.key)} = $l.${path(m.key)}][0]]) )`;
      return m.join === 'inner' ? `$$.left[${path(m.key)} in $$.right.${path(m.key)}].${pick}` : `$$.left.${pick}`;
    }
    case 'rename': return `$map($, function($r) { $merge([$r ~> $sift(function($v, $k) { ${m.map.map((e) => `$k != ${lit(e.from)}`).join(' and ')} }), { ${m.map.map((e) => `${lit(e.to)}: $r.${path(e.from)}`).join(', ')} }]) })`;
    case 'pick': return `$.{ ${m.fields.map((f) => `${lit(last(f))}: ${path(f)}`).join(', ')} }`;
  }
}

// JSONata gives undefined for no match and a lone item for a one-item list; state gets a list, or null for raw source.
export function shaped(mode: TransformMode['mode'], value: unknown): unknown {
  if (mode === 'jsonata') return value ?? null;
  if (mode === 'group' && value && typeof value === 'object' && !Array.isArray(value)) return [value];
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}
