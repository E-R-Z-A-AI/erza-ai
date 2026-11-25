import type { StopResponse } from '../../contracts/api.ts';
import type { Command } from '../context.ts';

export const stop: Command = async ({ api, opts, emit }) => {
  const r = await api.post<StopResponse>('/api/lifecycle/stop', { force: opts.force === true });
  const until = Date.now() + api.config.shutdownGraceMs * 3;
  let gone = false;
  while (!gone && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, api.config.cliPollMs / 4));
    gone = await fetch(`http://127.0.0.1:${api.config.port}/`).then(() => false, () => true);
  }
  const cancelled = r.running ? `Cancelled ${r.running} running session${r.running === 1 ? '' : 's'}. ` : '';
  emit({ ...r, stopped: gone }, `${cancelled}${gone ? 'ERZA has stopped.' : 'ERZA is still stopping; it ends on its own within a few seconds.'}`);
  return 0;
};
