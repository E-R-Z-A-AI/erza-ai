const PROFILE = /^\{\{\s*profile\s*\}\}$/;

// A template names no model of yours: its model steps carry this until a person chooses one.
export const isPlaceholder = (v: unknown): boolean => typeof v === 'string' && PROFILE.test(v.trim());

export const needsModel = (config: unknown): boolean => typeof config === 'object' && config !== null && isPlaceholder((config as Record<string, unknown>).profileId);
