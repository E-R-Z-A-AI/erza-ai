// Screens and ERZA tools with no use in the window; complete is false while the counter has run for less than the window.
export interface UsageUnusedResponse { since: string | null; days: number; complete: boolean; views: string[]; tools: string[] }
// One chunk of a document found for a question: where it is (file, page or section) and the text that matched.
export interface DocumentHit { projectId: string; projectName: string; path: string; title: string; section: string; page: number | null; pageTo: number | null; text: string; score: number }
// how: hybrid when both the word index and the embeddings answered; reranked when the cross-encoder re-ordered them.
export interface DocumentsSearchResponse { query: string; hits: DocumentHit[]; how: { words: boolean; meaning: boolean; reranked: boolean }; problems: string[] }
export interface DocumentCitation { n: number; path: string; page: number | null; section: string; projectId: string }
export interface DocumentsAnswerResponse { question: string; answer: string; model: string; citations: DocumentCitation[]; hits: DocumentHit[]; problems: string[] }
export interface DocumentsState { projectId: string; files: number; chunks: number; indexedAt: string | null; running: boolean; skipped: { path: string; reason: string }[]; problem: string | null }
