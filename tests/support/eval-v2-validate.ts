// node tests/support/eval-v2-validate.ts [--set <questions-v2.jsonl>] [--corpus <folder>]
// Checks a v2 question file and prints the coverage table. Prints counts and ids only, never a question.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import '../../server/src/load-env.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { parseJsonl } from './eval-v2/schema.ts';
import { validate } from './eval-v2/validate.ts';

const { values } = parseArgs({ options: { set: { type: 'string' }, corpus: { type: 'string' } } });
const live = loadConfig(process.env);
const setFile = values.set ?? path.join(live.dataDir, 'evaluations', 'questions-v2.jsonl');
const corpus = values.corpus ?? path.join(live.dataDir, 'evaluations', 'documents-corpus');
const parsed = parseJsonl(fs.readFileSync(setFile, 'utf8'));
const result = validate(parsed.rows, fs.existsSync(corpus) ? corpus : null);
const errors = [...parsed.errors, ...result.errors];
console.log(result.table);
if (!fs.existsSync(corpus)) console.log(`corpus folder not found, evidence files not checked: ${corpus}`);
for (const e of errors) console.log(`error: ${e}`);
console.log(errors.length ? `\n${errors.length} problem(s)` : '\nvalid');
process.exit(errors.length ? 1 : 0);
