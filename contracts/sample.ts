export const SAMPLE_NOTICE = 'Recorded sample: no agent ran.';

export interface SampleState {
  present: boolean;
  projectId: string | null;
  sessionIds: string[];
  workflowIds: string[];
  noteIds: string[];
  countInTotals: boolean;
  createdAt: string | null;
}
