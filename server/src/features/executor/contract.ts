// Names the session to the executor tools process; read there, so it lives with the contract, not the server code.
export const EXECUTOR_SESSION_ENV = 'ERZA_EXECUTOR_SESSION';
export type ActionKind = 'command' | 'write' | 'edit';
export type Decision = 'deny' | 'allow-in-sandbox' | 'require-human';

interface ActionBase { readonly actionId: string; readonly sessionId: string; readonly projectId: string; readonly cwd: string }
export type ActionRequest = Readonly<ActionBase & (
  | { kind: 'command'; command: string }
  | { kind: 'write'; path: string; content: string }
  | { kind: 'edit'; path: string; search: string; replace: string }
)>;

export interface PolicyDecision { decision: Decision; reasons: string[] }

// sha256 null: the file is gone.
export interface FileChange { path: string; sha256: string | null }

export interface ExecutorReceipt {
  actionId: string;
  sessionId: string;
  kind: ActionKind;
  decision: Decision;
  reasons: string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
  filesChanged: FileChange[];
  filesChangedTotal: number;
  startedAt: string;
  endedAt: string;
}

export interface ExecutorResponse { receipt: ExecutorReceipt; summary: string }
