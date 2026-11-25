import { celString } from '../expression/emit.ts';
import { listOf, NotMapped, param, type NodeMapping, type TranslateContext } from './types.ts';

const FIELD = /^[A-Za-z_][\w-]{0,63}(\.[A-Za-z_][\w-]{0,63}){0,3}$/;
const state = { root: 'state' } as const;

function setFields(p: Record<string, unknown>, cx: TranslateContext): { name: string; value: unknown }[] {
  const assigned = listOf(param(p, 'assignments.assignments'));
  if (assigned.length) return assigned.map((a) => ({ name: String(a.name ?? ''), value: a.value }));
  const values = p.values && typeof p.values === 'object' ? (p.values as Record<string, unknown>) : {};
  const out = ['string', 'number', 'boolean'].flatMap((t) => listOf(values[t]).map((a) => ({ name: String(a.name ?? ''), value: a.value })));
  if (!out.length && param(p, 'mode') === 'raw') throw new NotMapped(`its fields are written as raw JSON (${cx.name}); set them one by one in a Set step`);
  return out;
}

// A list step needs the list the step before it left; its path is that step's item.
const transform = (cx: TranslateContext, mode: Record<string, unknown>) => ({ node: { type: 'data.transform', config: { input: { lang: 'cel' as const, src: cx.input() }, output: cx.key, transform: mode } } });

const field = (v: unknown, what: string): string => {
  const f = String(v ?? '').trim();
  if (!FIELD.test(f)) throw new NotMapped(`its ${what} is not a plain field name`);
  return f;
};

export const DATA: readonly NodeMapping[] = [
  {
    sourceType: 'base.set', erza: 'data.set', requires: ['data.set'], produces: 'one', data: state, limits: ['other fields of the item are not carried on'],
    translate: (n, cx) => {
      const fields = setFields(n.parameters, cx).filter((f) => f.name);
      if (!fields.length) throw new NotMapped('it sets no field');
      const entries = fields.map((f, i) => `${celString(f.name)}: ${cx.cel(f.value, `fields[${i}]`)}`);
      const notes: string[] = [];
      if (param(n.parameters, 'includeOtherFields') === true || param(n.parameters, 'include') === 'all') notes.push('it also kept the other fields of the item; read those from the step before it');
      if (fields.some((f) => f.name.includes('.'))) notes.push('a field name with a dot is kept as one name, not as a nested field');
      return { node: { type: 'data.set', config: { sets: [{ key: cx.key, value: { lang: 'cel', src: `{ ${entries.join(', ')} }` } }] } }, ...(notes.length ? { changed: true, notes } : {}) };
    },
  },
  {
    sourceType: 'base.splitOut', erza: 'data.set', requires: ['data.set'], produces: 'many', data: state, limits: ['one field only'],
    translate: (n, cx) => {
      const name = String(param(n.parameters, 'fieldToSplitOut') ?? '');
      if (!name || name.includes(',')) throw new NotMapped('it splits out more than one field, or none');
      return { node: { type: 'data.set', config: { sets: [{ key: cx.key, value: { lang: 'cel', src: name.split('.').reduce((at, k) => `${at}[${celString(k)}]`, cx.input()) } }] } }, changed: true, notes: ['the list is kept whole in one state key; later steps read it as a list'] };
    },
  },
  {
    sourceType: 'base.limit', erza: 'data.transform', requires: ['data.transform'], produces: 'many', data: state, lists: true, limits: ['it runs on the list the step before it left'],
    translate: (n, cx) => transform(cx, { mode: 'limit', count: Number(param(n.parameters, 'maxItems') ?? 1), from: param(n.parameters, 'keep') === 'lastItems' ? 'end' : 'start' }),
  },
  {
    sourceType: 'base.sort', erza: 'data.transform', requires: ['data.transform'], produces: 'many', data: state, lists: true, limits: ['simple sorts by field only'],
    translate: (n, cx) => {
      if ((param(n.parameters, 'type') ?? 'simple') !== 'simple') throw new NotMapped('it sorts at random or with code, which has no counterpart');
      const by = listOf(param(n.parameters, 'sortFieldsUi.sortField')).map((s) => ({ field: field(s.fieldName, 'sort field'), order: s.order === 'descending' ? 'desc' : 'asc' }));
      if (!by.length) throw new NotMapped('it names no field to sort by');
      return transform(cx, { mode: 'sort', by });
    },
  },
  {
    sourceType: 'base.removeDuplicates', erza: 'data.transform', requires: ['data.transform'], produces: 'many', data: state, lists: true, limits: ['all fields or one field only'],
    translate: (n, cx) => {
      const compare = String(param(n.parameters, 'compare') ?? 'allFields');
      if (compare === 'allFields') return transform(cx, { mode: 'dedupe' });
      const fields = String(param(n.parameters, 'fieldsToCompare') ?? '').split(',').map((f) => f.trim()).filter(Boolean);
      if (compare !== 'selectedFields' || fields.length !== 1) throw new NotMapped('it compares several fields, or all but some, which has no counterpart');
      return transform(cx, { mode: 'dedupe', by: field(fields[0], 'field') });
    },
  },
  ...['base.aggregate', 'base.summarize', 'base.filter'].map((sourceType): NodeMapping => ({ sourceType, erza: null, requires: [], produces: 'many', data: state, lists: true, limits: ['this list step is not converted yet; rebuild it with a Transform step'] })),
];
