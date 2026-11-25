export const DASHBOARD_TABS = ['overview', 'cost', 'kit', 'results', 'approvals', 'schedules', 'work', 'knowledge'] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];
export const TAB_LABEL: Record<DashboardTab, string> = {
  overview: 'Overview', cost: 'Usage and cost', kit: 'Kit numbers', results: 'Results', approvals: 'Approvals', schedules: 'Schedules', work: 'Projects and agents', knowledge: 'Knowledge',
};
