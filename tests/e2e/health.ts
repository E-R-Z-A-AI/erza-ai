import type { Page } from '@playwright/test';

// The e2e bridge points Claude Code and Codex at missing programs on purpose; this answers the program check as if
// they were installed, so a test can choose them and still meet the real failure when a session starts.
export async function programsFound(page: Page): Promise<void> {
  await page.route('**/api/health', async (route) => {
    try {
      const health = await (await route.fetch()).json();
      await route.fulfill({ json: { ...health, providers: health.providers.map((p: { tool: object }) => ({ ...p, tool: { ...p.tool, found: true } })) } });
    } catch { /* a request the page dropped while it was in flight */ }
  });
}
