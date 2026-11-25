import type { SettingsResponse, SettingView } from '../../contracts/api.ts';
import { CliError } from '../api.ts';
import { need, UsageError, type Command } from '../context.ts';

const line = (s: SettingView) => `${s.key} = ${s.value ?? s.defaultValue ?? '(off)'}  [${s.source}${s.pending ? ', restart to apply' : s.restart ? ', at start' : ''}${s.editable ? '' : ', .env only'}]`;

export const settings: Command = async (ctx) => {
  const { api, emit, args } = ctx;
  const sub = args[0];
  if (sub === 'list' || sub === 'get') {
    const data = await api.get<SettingsResponse>('/api/settings');
    if (sub === 'get') {
      const key = need(ctx, 1, 'a setting name, such as ACC_MAX_RUNNING_SESSIONS');
      const s = data.settings.find((x) => x.key === key);
      if (!s) throw new CliError(`${key} is not a setting ERZA reads.`);
      emit(s, `${line(s)}\n${s.description}${s.locked ? `\n${s.locked}` : ''}`);
      return 0;
    }
    const words = args[1]?.toLowerCase();
    const shown = data.settings.filter((s) => !words || `${s.key} ${s.description}`.toLowerCase().includes(words));
    emit(shown, shown.map(line).join('\n') || 'No setting matches.');
    return 0;
  }
  if (sub === 'set' || sub === 'reset') throw new CliError('Settings are changed in the ERZA page, on the Settings screen. The command line only reads them.');
  throw new UsageError('settings: use list [<text>] or get <KEY>.');
};
