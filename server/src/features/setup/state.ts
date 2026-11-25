import { SETUP_LANGUAGES, SETUP_STEPS, type SetupLanguage, type SetupState } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { ROW_IDS } from './rows.ts';

const FILE = 'setup.json';

const isLanguage = (v: unknown): v is SetupLanguage => (SETUP_LANGUAGES as readonly unknown[]).includes(v);
const isStep = (v: unknown): v is SetupState['step'] => (SETUP_STEPS as readonly unknown[]).includes(v);
// A skipped row, or a whole screen.
const isSkipped = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => (ROW_IDS as readonly unknown[]).includes(id) || (SETUP_STEPS as readonly unknown[]).includes(id));
const isWhen = (v: unknown): v is string | null => v === null || (typeof v === 'string' && Number.isFinite(Date.parse(v)));
const valid = (v: unknown): v is SetupState => isRecord(v) && v.version === 1 && isLanguage(v.language) && isStep(v.step) && isSkipped(v.skipped) && isWhen(v.finishedAt);

// The system's language first; ACC_UI_LANGUAGE overrides it.
export function firstLanguage(config: Pick<Config, 'uiLanguage'>, locale = Intl.DateTimeFormat().resolvedOptions().locale): SetupLanguage {
  if (config.uiLanguage !== 'auto') return config.uiLanguage;
  return /^ar\b/i.test(locale) ? 'ar' : 'en';
}

export class SetupStateFile {
  private readonly store: Store;
  private readonly config: Pick<Config, 'uiLanguage'>;
  constructor(store: Store, config: Pick<Config, 'uiLanguage'>) { this.store = store; this.config = config; }

  // null: setup never ran on this data folder.
  saved(): SetupState | null {
    const value = this.store.readJsonOrAside<unknown>(FILE, null, (v) => v === null || valid(v));
    return valid(value) ? value : null;
  }

  current(): SetupState {
    return this.saved() ?? { version: 1, language: firstLanguage(this.config), step: 'welcome', skipped: [], finishedAt: null };
  }

  // Never holds a key, a path to a key, or a command: only the four fields below are taken from the page.
  change(body: Record<string, unknown>): SetupState {
    const next = { ...this.current() };
    if ('language' in body) { if (!isLanguage(body.language)) throw new HttpError(`language must be one of ${SETUP_LANGUAGES.join(', ')}.`); next.language = body.language; }
    if ('step' in body) { if (!isStep(body.step)) throw new HttpError(`step must be one of ${SETUP_STEPS.join(', ')}.`); next.step = body.step; }
    if ('skipped' in body) { if (!isSkipped(body.skipped)) throw new HttpError('skipped must list setup rows or screens by their id.'); next.skipped = [...new Set(body.skipped)]; }
    if ('finishedAt' in body) { if (!isWhen(body.finishedAt)) throw new HttpError('finishedAt must be a date or null.'); next.finishedAt = body.finishedAt; }
    this.store.writeJson(FILE, next);
    return next;
  }

  // Removes nothing that was installed, stored or registered.
  reset(): SetupState {
    const next: SetupState = { ...this.current(), step: 'welcome', skipped: [], finishedAt: null };
    this.store.writeJson(FILE, next);
    return next;
  }
}

// An existing data folder is never sent through setup; a setup left unfinished resumes where it stopped.
export const opensItself = (saved: SetupState | null, projects: number): boolean => saved === null ? projects === 0 : saved.finishedAt === null;
