import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

const services = path.resolve('server/src/features/connections/services');
const brands = path.resolve('web/public/brands');
const MONOGRAM = ['microsoft-teams', 'onedrive', 'openai', 'outlook-calendar', 'outlook-mail', 's3', 'sendgrid', 'slack', 'twilio', 'brave-search', 'tavily', 'serpapi', 'pipedrive', 'google-docs', 'wordpress', 'linkedin', 'supabase'];

test('every built-in service has a brand mark on disk or is in the monogram list', () => {
  for (const f of fs.readdirSync(services).filter((x) => x.endsWith('.json'))) {
    const def = JSON.parse(fs.readFileSync(path.join(services, f), 'utf8')) as { id: string; brand?: string };
    if (def.brand) expect(fs.existsSync(path.join(brands, `${def.brand}.svg`)), `${def.id}: missing ${def.brand}.svg`).toBe(true);
    else expect(MONOGRAM, `${def.id} has no brand and is not a listed monogram`).toContain(def.id);
  }
});
