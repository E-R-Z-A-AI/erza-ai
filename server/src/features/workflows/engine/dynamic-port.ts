import type { Scope } from '../../access/index.ts';
import type { MapItemStore } from './map-store.ts';
import type { ChildRequest } from './flow-port.ts';
import type { RunId, RunStatus } from './port.ts';

export interface DynamicLimits { mapMax: number; mapConcurrency: number; mapConcurrencyMax: number; routerContextChars: number; itemLabelChars: number; mapRolling?: boolean; chatReplyTimeoutMs: number; chatHistoryMax: number }
export interface ChildInfo { status: RunStatus; output: unknown; failure: string | null; costUsd?: number | null }
export interface RecordedRoute { case: string; reason: string; costUsd: number | null }

// What the map, AI router and wait-for-event steps reach ERZA through; absent where the host has none of it.
export interface DynamicBindings {
  limits: DynamicLimits;
  items: MapItemStore;
  // The key makes a start idempotent: a restart that starts the same child again gets the first run back.
  startChild(request: ChildRequest & { key: string }): Promise<RunId>;
  child(runId: RunId): Promise<ChildInfo | null>;
  cancelChild(runId: RunId, scope: Scope, reason: string): Promise<void>;
  recordedRoute(runId: RunId, nodeId: string, visit: number): Promise<RecordedRoute | null>;
  // What the run with every run below its root has left to spend; absent, a map starts its items without asking.
  budgetLeft?(runId: RunId, nodeId: string, projectId: string | null): Promise<number>;
}
