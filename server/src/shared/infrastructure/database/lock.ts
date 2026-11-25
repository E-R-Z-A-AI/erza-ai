import fs from 'node:fs';

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
};

export class DatabaseBusyError extends Error {}

// PGlite has no file lock of its own: a second process would open the folder and write unseen. One writer only.
export function takeLock(file: string): () => void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => { try { if (fs.readFileSync(file, 'utf8') === String(process.pid)) fs.rmSync(file); } catch { /* already gone */ } };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const holder = Number(fs.readFileSync(file, 'utf8'));
      if (Number.isInteger(holder) && holder > 0 && holder !== process.pid && alive(holder)) {
        throw new DatabaseBusyError(`The structured database is open in another ERZA process (pid ${holder}). Only one may write to it; stop the other one first.`);
      }
      fs.rmSync(file, { force: true });
    }
  }
  throw new Error(`The structured database lock ${file} could not be taken.`);
}
