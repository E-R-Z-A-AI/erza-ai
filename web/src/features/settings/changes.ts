import type { SettingChangeResponse, SettingConfirmNeeded, SettingView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

// null goes back to the environment value, or the default when the environment has none. A change that needs a confirm comes back as needsConfirm.
export function sendSetting(key: string, value: string | null, confirmDangerous: boolean): Promise<SettingChangeResponse | SettingConfirmNeeded> {
  const path = `/api/settings/${encodeURIComponent(key)}`;
  return value === null
    ? api(path, { method: 'DELETE', body: { confirmDangerous, askFirst: true } })
    : api(path, { method: 'PUT', body: { value, confirmDangerous, askFirst: true } });
}

export const needsConfirm = (r: SettingChangeResponse | SettingConfirmNeeded): r is SettingConfirmNeeded => 'needsConfirm' in r;

const changed = (r: SettingChangeResponse | SettingConfirmNeeded): SettingChangeResponse => {
  if (needsConfirm(r)) throw new Error(r.needsConfirm);
  return r;
};

export const sendConfirmed = async (key: string, value: string | null): Promise<SettingChangeResponse> => changed(await sendSetting(key, value, true));

// Undo confirms only when the server asks, so an ordinary or tightening undo works from any device; a loosening one stays the page's here.
export async function undoSetting(key: string, value: string | null): Promise<SettingChangeResponse> {
  const first = await sendSetting(key, value, false);
  return needsConfirm(first) ? sendConfirmed(key, value) : first;
}

// What Undo puts back: the value saved before, or nothing saved.
export const previousOf = (s: SettingView): string | null => (s.source === 'saved' ? s.value : null);

export const dangerousChoice = (s: SettingView, value: string | null) => (value === null ? undefined : s.options.find((o) => o.value === value && o.dangerous));

export const labelOf = (s: SettingView): string => s.plain?.label ?? s.key;
