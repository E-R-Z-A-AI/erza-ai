import { CheckCircle2, CircleDashed, KeyRound, TriangleAlert } from 'lucide-react';
import type { ConnectionView, TokenState } from '../../../../contracts/connections.ts';
import type { StateLook } from '../../shared/status.ts';

export const NOT_CONNECTED: StateLook = { label: 'Not connected', tone: 'neutral', icon: CircleDashed };
const TOKEN: Record<TokenState, StateLook> = {
  ok: { label: 'Connected', tone: 'ok', icon: CheckCircle2 },
  none: { label: 'Connected', tone: 'ok', icon: KeyRound, hint: 'Uses a saved key or login; ERZA cannot tell if the service still accepts it until a call is made' },
  expiring: { label: 'Token runs out soon', tone: 'warn', icon: TriangleAlert, hint: 'It cannot be renewed on its own' },
  expired: { label: 'Token expired', tone: 'bad', icon: TriangleAlert },
  reconnect: { label: 'Connect again', tone: 'bad', icon: TriangleAlert },
};

export const tokenLook = (c: ConnectionView): StateLook => TOKEN[c.tokenState];

export function serviceLook(accounts: ConnectionView[]): StateLook {
  if (!accounts.length) return NOT_CONNECTED;
  const worst = accounts.find((a) => a.tokenState === 'reconnect' || a.tokenState === 'expired') ?? accounts.find((a) => a.tokenState === 'expiring');
  return worst ? tokenLook(worst) : TOKEN.ok;
}

export const CATEGORY_LABEL: Record<string, string> = { email: 'Email', chat: 'Chat', developer: 'Developer', ai: 'AI', data: 'Data', commerce: 'Commerce', custom: 'Imported' };
export const categoryLabel = (id: string): string => CATEGORY_LABEL[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
