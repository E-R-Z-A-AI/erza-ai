export interface Citation { sourceId: string; project: string | null; path: string; title: string; snippet: string; score: number }
// staff: a person of the client who took a handed-off conversation.
export interface ChatMessage { role: 'assistant' | 'user' | 'staff'; text: string; at: string; citations?: Citation[] }

// What an "Answer from knowledge" step keeps: found is false, and answer says so, when nothing relevant was retrieved.
export interface KnowledgeAnswer { answer: unknown; found: boolean; citations: Citation[] }

// awaiting: the workflow is waiting for the person's next message in this conversation (the run id).
// handoff: the workflow handed the conversation to staff and waits for them.
export interface WorkflowChatReply { runId: string; status: string; reply: string | null; replies: string[]; citations: Citation[]; awaiting: boolean; failure: string | null; handoff?: boolean; started?: true }
