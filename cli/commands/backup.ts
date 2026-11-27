import { BackupError, createBackup, dumpStopped, restoreBackup } from '../../server/src/features/lifecycle/local.ts';
import { CliError } from '../api.ts';
import { need, type Command } from '../context.ts';

const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`);

const wrap = <T>(work: () => T): T => {
  try { return work(); } catch (e) { if (e instanceof BackupError) throw new CliError(e.message); throw e; }
};

export const backup: Command = async ({ api, opts, emit }) => {
  const structured = await structuredDump(api);
  const r = wrap(() => createBackup(api.config, { out: opts.out, full: opts.full, structured }));
  const lines = [
    `Backed up ${r.manifest.files} files (${size(r.manifest.bytes)}) to ${r.dir}`,
    `Left out: ${r.manifest.left.join(', ') || 'nothing'}${r.manifest.full ? '' : ' (indexes are rebuilt; --full keeps them)'}`,
    ...(r.pruned.length ? [`Removed ${r.pruned.length} older backup${r.pruned.length === 1 ? '' : 's'} beyond ACC_BACKUP_KEEP=${api.config.backupKeep}.`] : []),
  ];
  emit(r, lines.join('\n'));
  return 0;
};

// From ERZA when it runs, since it holds the database; from the folder itself when ERZA is stopped.
async function structuredDump(api: Parameters<Command>[0]['api']): Promise<Uint8Array | null> {
  try { return await dumpStopped(api.config.dataDir); } catch (e) {
    if (!/open in another ERZA process/.test((e as Error).message)) throw e;
    const r = await api.post<{ dump: string | null }>('/api/lifecycle/structured-dump');
    return r.dump ? Buffer.from(r.dump, 'base64') : null;
  }
}

export const restore: Command = async (ctx) => {
  const { api, emit } = ctx;
  const from = need(ctx, 0, 'the backup folder to restore');
  const { port } = api.config;
  if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) throw new CliError(`Something answers on port ${port}. If it is ERZA, stop it first: npm run erza -- stop`);
  const r = wrap(() => restoreBackup(api.config, from));
  emit(r, [
    `Restored the backup of ${r.manifest.createdAt} into ${api.config.dataDir}.`,
    r.safety ? `What it replaced is kept at ${r.safety}.` : 'There was no data to replace.',
    'Start ERZA with npm start.',
  ].join('\n'));
  return 0;
};
