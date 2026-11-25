import type { InstallOffer } from '../../../../contracts/api.ts';
import table from './installers.json' with { type: 'json' };

interface Installer { winget: string | null; page: string; elevates: boolean }
const INSTALLERS = table as Record<string, Installer>;
const WINGET_ID = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

export const isInstaller = (id: string): boolean => Object.hasOwn(INSTALLERS, id);

// --source winget: the Store edition of PowerShell cannot start inside a process container.
export function wingetCommand(id: string): string {
  if (!WINGET_ID.test(id)) throw new Error(`Not a winget package id: ${id}`);
  return `winget install --id ${id} --exact --source winget`;
}

// The only source of a command setup runs: the row in installers.json, never anything the page sent.
export function installOffer(id: string, winget: boolean): InstallOffer | null {
  if (!isInstaller(id)) return null;
  const row = INSTALLERS[id];
  return { command: winget && row.winget ? wingetCommand(row.winget) : null, page: row.page, elevates: row.elevates };
}
