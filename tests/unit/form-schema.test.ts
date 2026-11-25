import { describe, expect, it } from 'vitest';
import { formFields, readSubmission, type FormShape } from '../../server/src/features/workflows/triggers/forms/schema.ts';
import { triggerNeed } from '../../server/src/features/workflows/triggers/trigger-need.ts';

const schema = {
  type: 'object', required: ['name', 'age'],
  properties: {
    name: { type: 'string', title: 'Name', maxLength: 40 },
    email: { type: 'string', format: 'email' },
    when: { type: 'string', format: 'date' },
    size: { type: 'string', enum: ['S', 'M', 'L'] },
    age: { type: 'integer', minimum: 18, maximum: 99 },
    score: { type: 'number' },
    agree: { type: 'boolean', default: false },
  },
};

describe('form schema subset', () => {
  it('reads every supported field type and the required list', () => {
    const shape = formFields(schema, 50) as FormShape;
    expect(shape.fields.map(([n, f]) => `${n}:${f.type}`)).toEqual(['name:string', 'email:string', 'when:string', 'size:string', 'age:integer', 'score:number', 'agree:boolean']);
    expect(shape.required).toEqual(['name', 'age']);
  });

  it('names the field it cannot show instead of dropping it', () => {
    expect(formFields({ type: 'object', properties: { a: { type: 'object', properties: {} } } }, 50)).toEqual({ problem: expect.stringContaining('"a"') });
    expect(formFields({ type: 'object', properties: { list: { type: 'array', items: { type: 'string' } } } }, 50)).toEqual({ problem: expect.stringContaining('"list"') });
    expect(formFields({ type: 'object', properties: { x: { oneOf: [] } } }, 50)).toEqual({ problem: expect.stringContaining('"x"') });
    expect(formFields({ type: 'object', properties: { r: { $ref: '#/a', type: 'string' } } }, 50)).toEqual({ problem: expect.stringContaining('$ref') });
    expect(formFields({ type: 'object', properties: { f: { type: 'string', format: 'erza-file' } } }, 50)).toEqual({ problem: expect.stringContaining('"f"') });
    expect(formFields({ type: 'object', properties: { '<b>': { type: 'string' } } }, 50)).toHaveProperty('problem');
    expect(formFields(schema, 3)).toEqual({ problem: expect.stringContaining('ACC_FORM_MAX_FIELDS') });
    expect(formFields({ type: 'object', properties: {}, required: ['ghost'] }, 50)).toHaveProperty('problem');
  });

  it('fails the publish of a form workflow whose inputs it cannot show, and a page outside a form workflow', () => {
    expect(triggerNeed('trigger.form', {}, { inputs: schema })).toBeNull();
    expect(triggerNeed('trigger.form', {}, { inputs: { type: 'object', properties: { a: { type: 'array' } } } })).toMatch(/"a"/);
    expect(triggerNeed('form.page', { fields: { a: { type: 'string' } } }, { inputs: {}, entryType: 'trigger.manual' })).toMatch(/Form trigger/);
    expect(triggerNeed('form.page', { fields: { a: { type: 'string' } } }, { inputs: {}, entryType: 'trigger.form' })).toBeNull();
  });
});

describe('reading a submission', () => {
  const shape = formFields(schema, 50) as FormShape;
  const read = (q: string) => readSubmission(shape, new URLSearchParams(q), { fieldChars: 30 });

  it('keeps known fields, drops unknown ones and parses numbers strictly', () => {
    expect(read('name=Ann&age=30&score=2.5&agree=on&size=M&extra=x&_csrf=t')).toEqual({ values: { name: 'Ann', age: 30, score: 2.5, agree: true, size: 'M' } });
    expect(read('name=Ann&age=30')).toEqual({ values: { name: 'Ann', age: 30, agree: false } });
  });

  it('refuses missing required fields, bad numbers, out-of-range, over-long, unknown choices, bad email and date', () => {
    const errors = (q: string) => ('errors' in read(q) ? Object.keys((read(q) as { errors: object }).errors) : []);
    expect(errors('age=30')).toEqual(['name']);
    expect(errors('name=A&age=3e1')).toEqual(['age']);
    expect(errors('name=A&age=12')).toEqual(['age']);
    expect(errors('name=A&age=30&score=1,5')).toEqual(['score']);
    expect(errors(`name=${'x'.repeat(31)}&age=30`)).toEqual(['name']);
    expect(errors('name=A&age=30&size=XL')).toEqual(['size']);
    expect(errors('name=A&age=30&email=nope')).toEqual(['email']);
    expect(errors('name=A&age=30&when=2026-13-40')).toEqual(['when']);
  });
});
