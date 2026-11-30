// Which rail block each screen belongs to; pure, so the rule can be tested without the screens.
export const PRIMARY = ['home', 'inbox', 'chats', 'projects'];
const DEVELOPER = ['workflows', 'models', 'apps', 'skills', 'packs', 'mcp', 'trial'];
const ORDER = [...PRIMARY, 'workflows', 'apps', 'schedules', 'personas', 'models', 'memory', 'map', 'dashboard', 'activity', 'skills', 'packs', 'mcp', 'guide', 'trial'];
// Advanced screens wait behind More; their addresses, Search and Ctrl K still reach them.
const MORE = ['schedules', 'apps', 'skills', 'packs', 'mcp', 'map', 'dashboard', 'activity'];
export const PROJECT_MAIN = ['sessions', 'work', 'artifacts', 'permissions'];
const PROJECT_ORDER = [...PROJECT_MAIN, 'overview', 'knowledge', 'project-settings', 'harness', 'kit'];
const PROJECT_DEVELOPER = ['harness', 'kit'];

const inOrder = (order: string[]) => (a: string, b: string) => order.indexOf(a) - order.indexOf(b);

// The screen on show is always listed, so the rail never hides where the person is.
export function planGlobal(ids: string[], developer: boolean, view: string): { primary: string[]; main: string[]; more: string[] } {
  const rest = ids.filter((id) => !PRIMARY.includes(id)).sort(inOrder(ORDER));
  const primary = PRIMARY.filter((id) => ids.includes(id));
  if (developer) return { primary, main: rest.filter((id) => !MORE.includes(id)), more: rest.filter((id) => MORE.includes(id)) };
  return { primary, main: [], more: rest.filter((id) => !DEVELOPER.includes(id) || id === view) };
}

export function planProject(ids: string[], developer: boolean, view: string): { main: string[]; more: string[] } {
  const sorted = [...ids].sort(inOrder(PROJECT_ORDER));
  if (developer) return { main: sorted, more: [] };
  const shown = sorted.filter((id) => !PROJECT_DEVELOPER.includes(id) || id === view);
  return { main: shown.filter((id) => PROJECT_MAIN.includes(id)), more: shown.filter((id) => !PROJECT_MAIN.includes(id)) };
}
