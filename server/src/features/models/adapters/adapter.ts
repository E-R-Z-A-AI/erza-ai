import type { ModelCategory } from '../../../../../contracts/api.ts';
import type { Gateway } from '../gateway.ts';
import type { ChatService, DecisionService, EmbeddingService, OcrService, Transcriber } from '../types.ts';

export interface ServiceOf { embeddings: EmbeddingService; transcription: Transcriber; ocr: OcrService; chat: ChatService; decisions: DecisionService }

// A protocol: the categories it can serve, and a request that only checks the endpoint answers.
export interface AdapterDef {
  needsModel: boolean;
  probe: string;
  build: { [C in ModelCategory]?: (gateway: Gateway) => ServiceOf[C] };
}
