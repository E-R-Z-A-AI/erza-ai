// Imported first by every entry point: modules below read their settings when they load.
import { ENV_FILE, loadEnvFile } from './shared/env-file.ts';
import { applySaved } from './shared/saved-settings.ts';

loadEnvFile(ENV_FILE);
// The environment and .env alone, before the values saved on the Settings screen: what Reset goes back to.
export const ENVIRONMENT: NodeJS.ProcessEnv = { ...process.env };
const skipped = applySaved(process.env);
if (skipped.length) console.warn(`Saved settings not applied (no longer valid; change them on the Settings screen): ${skipped.join(', ')}`);
