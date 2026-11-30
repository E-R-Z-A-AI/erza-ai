// The screens the web app has; the assistant may only propose opening one of these.
export const VIEW_IDS = ['home', 'inbox', 'chats', 'search', 'dashboard', 'projects', 'memory', 'skills', 'packs', 'schedules', 'mcp', 'agents', 'personas', 'map', 'models', 'activity', 'settings', 'kit', 'overview', 'work', 'harness', 'tasks', 'sessions', 'permissions', 'project-settings', 'knowledge', 'artifacts', 'guide', 'trial', 'personal', 'workflows', 'apps'] as const;
export type ViewId = (typeof VIEW_IDS)[number];
// The user guide: docs/*.md, served read-only from a fixed list; file is relative to docs/.
export interface GuidePage { slug: string; file: string; title: string; group: string }
export interface GuidePagesResponse { pages: GuidePage[] }
export interface GuidePageResponse { page: GuidePage; text: string }
