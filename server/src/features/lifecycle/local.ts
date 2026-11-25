// What the CLI may run while the bridge is stopped: checks, backup and restore, and the autostart script; nothing here starts a service.
export { autostartScript, type AutostartAction } from './autostart.ts';
export { BackupError, createBackup, restoreBackup } from './backup.ts';
export { runChecks } from './checks.ts';
export { check, formatChecks } from './prerequisites.ts';
export { machineProbes, REPO_ROOT, savedModelTargets } from './probes.ts';
export { lastOutcome } from './version-watch.ts';
export { dumpStopped } from '../../shared/infrastructure/database/embedded-backup.ts';
