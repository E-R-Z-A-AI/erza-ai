import fs from 'node:fs';
import path from 'node:path';

const [dir, mark] = process.argv.slice(2);
const inputs = JSON.parse(fs.readFileSync(path.join(dir, 'inputs.json'), 'utf8'));
const body = fs.readFileSync(path.join(dir, 'code.js'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const out = await new AsyncFunction('inputs', body)(inputs);
process.stdout.write(`\n${mark}${JSON.stringify(out ?? null)}\n`, () => process.exit(0));
