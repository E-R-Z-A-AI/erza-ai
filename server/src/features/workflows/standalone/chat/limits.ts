import fs from 'node:fs';
import path from 'node:path';

// What the bundle was tested with: behaviour travels in the bundle, operations stay with the client.
export interface BundleLimits {
  ragPrompt: string; ragNotFound: string; ragTopK: number; ragMinScore: number; ragSnippetChars: number; ragQueryChars: number; ragContextTurns: number;
  searchLimit: number; chatHistoryMax: number; chatReplyTimeoutMs: number; linkHosts: string[]; foreachMax: number; routerContextChars: number;
  guard: { regexChars: number; textChars: number; threshold: number; checkPrompt: string; retryPrompt: string };
}

export function loadLimits(root: string): BundleLimits | null {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'closure', 'limits.json'), 'utf8')) as BundleLimits; } catch { return null; }
}
