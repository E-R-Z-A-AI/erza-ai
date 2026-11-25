import { openBrowser } from '../../server/src/shared/open-browser.ts';
import { PAIR_PAGE, PAIRING_ROUTE } from '../../server/src/shared/security.ts';
import { CliError } from '../api.ts';
import type { Command } from '../context.ts';

interface Pairing { code?: string; opened?: true; expiresInSeconds: number }

const PAGE_ONLY = 'ERZA no longer prints a pairing link here: the token file may not mint one. Pair a phone from the ERZA page (Settings), or copy the link from the terminal where ERZA started.';

export const open: Command = async ({ api, opts, emit }) => {
  if (opts.device || opts['no-launch']) throw new CliError(PAGE_ONLY);
  const r = await api.post<Pairing>(PAIRING_ROUTE);
  if (r.opened) {
    emit({ opened: true, expiresInSeconds: r.expiresInSeconds }, `Opening ERZA in your browser; the link works once and expires in ${r.expiresInSeconds} seconds.`);
    return 0;
  }
  const url = `${api.base()}${PAIR_PAGE}?code=${r.code}`;
  openBrowser(url);
  emit({ url, expiresInSeconds: r.expiresInSeconds }, `Opening ERZA in your browser; the link works once and expires in ${r.expiresInSeconds} seconds:
${url}`);
  return 0;
};
