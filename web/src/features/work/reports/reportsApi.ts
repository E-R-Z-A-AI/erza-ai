export const reportsPath = (projectId: string, periods: number | null): string => `/api/projects/${encodeURIComponent(projectId)}/work/reports${periods ? `?periods=${periods}` : ''}`;
