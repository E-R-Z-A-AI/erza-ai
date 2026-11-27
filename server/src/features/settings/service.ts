import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { SettingChangeResponse, SettingOption, SettingsMachine, SettingView } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { configKeys, loadConfig, type Config, type ConfigKey } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { applySaved, readSaved, ruleFor, settable, SETTINGS_FILE, type KeyRule, type SavedSettings } from '../../shared/saved-settings.ts';
import type { Store } from '../../shared/store.ts';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const HIDDEN = '•••';

// A value is shown only once it cannot carry a credential.
const shownValue = (raw: string | undefined, rule: KeyRule): string | null => (raw === undefined ? null : rule.hidden ? HIDDEN : redactSecrets(raw).text);

// Choices only another feature knows (its agents, their modes), handed in by the composition root under the key they fill.
export type SettingOptions = Record<string, (values: NodeJS.ProcessEnv) => SettingOption[]>;

export interface SettingsDeps {
  config: Config;
  store: Store;
  // The environment and .env alone, without saved values: what Reset returns to.
  environment: NodeJS.ProcessEnv;
  // Kept in step with saved values, so programs started later (the CLI, ERZA's own tools) read the same settings.
  mirror?: NodeJS.ProcessEnv;
  audit: Audit;
  options?: SettingOptions;
  // Whether new chats would start with permissions bypassed under this config.
  bypassed?: (config: Config) => boolean;
}

export class SettingsService {
  private readonly deps: SettingsDeps;
  private saved: Record<string, string>;
  private readonly started: NodeJS.ProcessEnv;

  constructor(deps: SettingsDeps) {
    this.deps = deps;
    const env = { ...deps.environment };
    const skipped = applySaved(env);
    this.saved = Object.fromEntries(Object.entries(readSaved(deps.store.dir)).filter(([k]) => !skipped.includes(k)));
    this.started = env;
  }

  private effective(saved = this.saved): NodeJS.ProcessEnv { return { ...this.deps.environment, ...saved }; }

  private options(key: ConfigKey, rule: KeyRule, env: NodeJS.ProcessEnv): SettingOption[] {
    const given = this.deps.options?.[key.name];
    if (given) return given(env);
    return key.options.map((value) => ({ value, label: rule.plain?.options?.[value] ?? value }));
  }

  private view(key: ConfigKey, env: NodeJS.ProcessEnv): SettingView {
    const rule = ruleFor(key.name);
    const editable = settable(key, rule) && (key.kind !== 'text' || rule.free === true || this.deps.options?.[key.name] !== undefined);
    const { options: _labels, ...plain } = rule.plain ?? { group: '', rank: 0, label: '' };
    return {
      key: key.name, kind: key.kind, description: rule.hidden ? `${rule.text} ${rule.hidden}` : rule.text,
      value: shownValue(env[key.name], rule), defaultValue: key.fallback ?? rule.default ?? null, environmentValue: shownValue(this.deps.environment[key.name], rule),
      source: this.saved[key.name] !== undefined ? 'saved' : this.deps.environment[key.name] !== undefined ? 'environment' : 'default',
      editable, locked: editable ? null : rule.locked ?? 'Free text, such as a path, a program or instructions: set it in .env.',
      restart: rule.atStart === true, pending: rule.atStart === true && env[key.name] !== this.started[key.name],
      options: editable ? this.options(key, rule, env) : [], plain: rule.plain ? plain : null, internal: rule.internal === true, risky: rule.risky ?? null,
    };
  }

  list(): SettingView[] {
    const env = this.effective();
    return configKeys(env).map((k) => this.view(k, env));
  }

  machine(): SettingsMachine {
    const { config, store } = this.deps;
    let version = '';
    try { version = (JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version?: string }).version ?? ''; } catch { /* shown as unknown */ }
    return { dataDir: config.dataDir, settingsFile: path.join(store.dir, SETTINGS_FILE), backupDir: config.backupDir, backupKeep: config.backupKeep, isolationDir: config.isolationDir, version, node: process.versions.node };
  }

  private key(name: string): ConfigKey {
    const key = configKeys(this.effective()).find((k) => k.name === name);
    if (!key) throw new HttpError(`${name} is not a setting ERZA reads.`, 404);
    return key;
  }

  set(name: string, raw: unknown, confirmDangerous: boolean): SettingChangeResponse {
    const key = this.key(name);
    const before = this.effective();
    const shown = this.view(key, before);
    if (!shown.editable) throw new HttpError(`${name} cannot be changed here. ${shown.locked}`, 403);
    if (typeof raw !== 'string' || (!raw.trim() && !ruleFor(name).free)) throw new HttpError('value must be a non-empty string; Reset goes back to the environment value.');
    const value = raw.trim();
    if ((shown.options.length || this.deps.options?.[name]) && !shown.options.some((o) => o.value === value)) throw new HttpError(`${name} must be one of ${shown.options.map((o) => o.value).join(', ')}.`);
    return this.change(key, { ...this.saved, [name]: value }, confirmDangerous, `${name} = ${value}`);
  }

  reset(name: string, confirmDangerous: boolean): SettingChangeResponse {
    const key = this.key(name);
    if (this.saved[name] === undefined) return { setting: this.view(key, this.effective()), applied: 'now' };
    const { [name]: _gone, ...rest } = this.saved;
    return this.change(key, rest, confirmDangerous, `${name} back to ${this.deps.environment[name] === undefined ? 'its default' : 'the environment value'}`);
  }

  private change(key: ConfigKey, saved: Record<string, string>, confirmDangerous: boolean, what: string): SettingChangeResponse {
    const { config, store, mirror, audit, bypassed } = this.deps;
    const before = loadConfig(this.effective());
    let after: Config;
    try { after = loadConfig(this.effective(saved)); } catch (e) { throw new HttpError((e as Error).message); }
    const { risky, riskyWhen } = ruleFor(key.name);
    const inRisky = (e: NodeJS.ProcessEnv) => riskyWhen!.includes(e[key.name] ?? '');
    if (risky && !confirmDangerous && (!riskyWhen || (inRisky(this.effective(saved)) && !inRisky(this.effective())))) throw new HttpError(`${risky} Confirm to change it.`, 409);
    if (bypassed && !confirmDangerous && !bypassed(before) && bypassed(after)) {
      throw new HttpError('New chats would then start with permissions bypassed: the agent acts without asking you, on anything it can reach. Confirm to choose it.', 409);
    }
    this.saved = saved;
    store.writeJson(SETTINGS_FILE, { values: saved } satisfies SavedSettings);
    const now = saved[key.name] ?? this.deps.environment[key.name];
    if (mirror) { if (now === undefined) delete mirror[key.name]; else mirror[key.name] = now; }
    const restart = ruleFor(key.name).atStart === true;
    if (!restart) {
      const live = config as unknown as Record<string, unknown>;
      for (const [field, value] of Object.entries(after)) if (!isDeepStrictEqual(value, (before as unknown as Record<string, unknown>)[field])) live[field] = value;
    }
    audit({ actor: 'person', area: 'settings', action: 'setting changed', detail: what, outcome: restart ? 'saved; applies after restart' : 'applied' });
    return { setting: this.view(key, this.effective()), applied: restart ? 'restart' : 'now' };
  }
}
