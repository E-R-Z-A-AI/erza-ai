import fs from 'node:fs';

// The line the next bridge reads back as the outcome of a restart or an update.
export const RESULT_MARK = 'RESULT ';

export function logLine(file: string, text: string): void {
  try { fs.appendFileSync(file, `${new Date().toISOString()} ${text}\n`); } catch { /* the log is a record, never a reason to fail */ }
}
