// The run's own branch under the card prefix, and an item run's branch beside it; both pass the card-branch check.
export const runBranchName = (prefix: string, segment: string, runId: string): string => `${prefix}/${segment}-${runId.slice(0, 8)}`;
export const itemBranchName = (runBranch: string, itemRunId: string): string => `${runBranch}-${itemRunId.slice(0, 8)}`;
