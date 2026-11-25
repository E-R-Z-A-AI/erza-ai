// Builds the rich fixture repository in the temp folder and prints its path, for manual inspection and the browser tests.
import { richRepo } from '../tests/support/fixture.ts';

console.log(richRepo(process.argv[2] ?? 'demo'));
