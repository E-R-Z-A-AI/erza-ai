// What the rest of the app asks a model service for, whatever provider serves it.
export interface EmbeddingService {
  readonly id: string;
  readonly dimensions: number;
  embed(texts: string[], purpose: 'query' | 'document', signal?: AbortSignal): Promise<Float32Array[]>;
}

export interface TranscriptSegment { startMs: number; endMs: number; speaker: string | null; text: string }
// language: an ISO code the service should transcribe in; absent or 'auto', the service decides. diarize false: no speaker labels.
export interface TranscribeOptions { language?: string; diarize?: boolean; prompt?: string }

export interface Transcriber {
  readonly id: string;
  readonly accepts: readonly string[];
  transcribe(file: { path: string; mime: string }, signal?: AbortSignal, options?: TranscribeOptions): Promise<{ text: string; segments: TranscriptSegment[]; language?: string | null }>;
}

export interface OcrService {
  readonly id: string;
  readonly accepts: readonly string[];
  toMarkdown(file: { path: string; mime: string }, signal?: AbortSignal): Promise<string>;
}

// Typed questions about a state, answered with probabilities (the System One request shared by TypeSafe Jev and Laya).
export type DecisionQuestion =
  | { type: 'noul'; instructions?: unknown; criteria?: { true: unknown; false: unknown } }
  | { type: 'choice'; instructions?: unknown; criteria: Record<string, unknown> }
  | { type: 'score'; instructions?: unknown; criteria: unknown[] };
export type DecisionAnswer =
  | { type: 'noul'; noul: number }
  | { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence?: number }
  | { type: 'score'; score: number; probabilities: Record<string, number>; legend?: Record<string, unknown>; confidence?: number };
export interface DecisionService {
  readonly id: string;
  ask(state: unknown, questions: Record<string, DecisionQuestion>, signal?: AbortSignal): Promise<Record<string, DecisionAnswer>>;
}

// Text in, text out, through a local or remote chat model. json: a JSON schema the reply must follow, where the provider supports it.
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface ChatService {
  readonly id: string;
  // whole: the reply is used as a complete text (a whole file), so a reply cut off at the token limit is an error.
  complete(messages: ChatMessage[], options?: { json?: Record<string, unknown>; maxTokens?: number; signal?: AbortSignal; whole?: boolean }): Promise<string>;
  // Loads the model ahead of the first real call, where the provider supports it.
  warm?(signal?: AbortSignal): Promise<void>;
}
