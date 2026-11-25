// The JSONata process: forked with no environment, a heap cap and file reads limited to its own code; it imports jsonata and nothing of ERZA.
interface Job { id: number; src: string; input: unknown; options: { timeout: number; stack: number; sequence: number }; outputBytes: number }
type Expression = { evaluate(input: unknown): Promise<unknown> };

const library = process.argv[2] ?? '';
let jsonata: ((src: string, options: Job['options']) => Expression) | null = null;

const failureOf = (code: unknown): string => (code === 'D1012' ? 'timeout' : typeof code === 'string' && code.startsWith('S0') ? 'syntax' : 'runtime');

process.on('message', async (raw: unknown) => {
  const job = raw as Job;
  try {
    jsonata ??= (await import(library)).default;
    const result = await jsonata!(job.src, job.options).evaluate(job.input);
    const text = result === undefined ? undefined : JSON.stringify(result);
    if (text !== undefined && text.length > job.outputBytes) { process.send!({ id: job.id, ok: false, failure: 'output-size', message: `The transform result is larger than ${job.outputBytes} bytes.` }); return; }
    process.send!({ id: job.id, ok: true, value: text === undefined ? null : JSON.parse(text) });
  } catch (e) {
    const err = e as { code?: unknown; message?: unknown };
    process.send!({ id: job.id, ok: false, failure: failureOf(err.code), message: `${typeof err.code === 'string' ? `${err.code}: ` : ''}${typeof err.message === 'string' ? err.message : 'The transform failed.'}` });
  }
});
