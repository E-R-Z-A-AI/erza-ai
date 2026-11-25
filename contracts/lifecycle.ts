// One line of the health report shared by `erza doctor`, setup and the Getting started checklist.
export const CHECK_STATES = ['pass', 'warn', 'fail', 'skip'] as const;
export type CheckState = (typeof CHECK_STATES)[number];
export interface CheckResult { id: string; label: string; state: CheckState; detail: string; fix: string | null }
export interface GettingStartedSteps { profile: boolean; project: boolean; models: boolean; chat: boolean }
export interface LifecycleChecksResponse { checks: CheckResult[]; steps: GettingStartedSteps; checkedAt: string }
export type DataBoundaryKind = 'provider' | 'model' | 'remote-access' | 'memory';
export interface DataBoundaryService { id: string; kind: DataBoundaryKind; label: string; destination: string; detail: string }
export interface HeldLabel { label: string; source: string }
export interface HeldLabelsResponse { labels: HeldLabel[] }
export interface DataBoundaryReport { guard: { on: boolean; mode: 'block' | 'warn' }; services: DataBoundaryService[]; checkedAt: string }
export interface StopResponse { stopping: true; running: number }
