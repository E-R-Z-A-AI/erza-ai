import fs from 'node:fs';
import type { ModelCategory } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';

export interface FamilyPull { name: string; sizeGb: number; minRamGb: number }
export interface ModelFamily {
  id: string; match: RegExp; rank: Partial<Record<ModelCategory, number>>; languages: string[];
  dimensions: number | null; pull: FamilyPull[]; minRamGb: number; note: string;
}

export function loadFamilies(config: Config): ModelFamily[] {
  const raw: unknown = JSON.parse(fs.readFileSync(config.modelFamiliesFile, 'utf8'));
  if (!Array.isArray(raw)) throw new Error(`${config.modelFamiliesFile} must hold a list of model families.`);
  return raw.map((f) => {
    if (!f.id || !f.match || typeof f.rank !== 'object') throw new Error(`${config.modelFamiliesFile}: family '${f.id ?? '?'}' is incomplete.`);
    return { id: f.id, match: new RegExp(f.match, 'i'), rank: f.rank, languages: f.languages ?? ['en'], dimensions: f.dimensions ?? null, pull: f.pull ?? [], minRamGb: f.minRamGb ?? 0, note: f.note ?? '' };
  });
}

export const familyOf = (families: ModelFamily[], model: string): ModelFamily | null => families.find((f) => f.match.test(model)) ?? null;

export const multilingual = (f: ModelFamily): boolean => f.languages.includes('multi');

// A model can serve a category its family lists; a text model may also read scans, since many do. An unknown model fits everywhere.
export function fits(family: ModelFamily | null, category: ModelCategory): boolean {
  if (!family || category in family.rank) return true;
  return category === 'ocr' && 'chat' in family.rank && !('embeddings' in family.rank);
}
