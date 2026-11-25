const ENGLISH = /^(what|who|whom|whose|where|when|why|how|which|is|are|was|were|does|do|did|can|could|should|will|would|has|have)\b/i;
const ARABIC = /^(ما|ماذا|من|أين|وين|متى|لماذا|ليش|كيف|هل|أي|شو|ايش|إيش|كم)(?=\s|$)/;

// Short and asked as a question, not given as a task: the draft ERZA can often answer from what it already holds.
export function readsAsQuestion(draft: string, maxChars: number): boolean {
  const text = draft.trim();
  if (!text || text.length > maxChars || text.includes('\n')) return false;
  return /[?؟]$/.test(text) || ENGLISH.test(text) || ARABIC.test(text);
}
