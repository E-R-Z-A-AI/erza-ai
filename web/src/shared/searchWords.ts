export const hasWords = (haystack: string, words: string) => !words || words.split(/\s+/).every((w) => haystack.toLowerCase().includes(w));
