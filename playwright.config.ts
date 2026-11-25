import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const port = Number(process.env.ACC_E2E_PORT ?? 4527);
// One data folder per run; workers inherit the variable, so they agree on it.
process.env.ACC_E2E_RUN ??= String(Date.now());
const scratch = path.join(import.meta.dirname, '.acc-test');
fs.mkdirSync(scratch, { recursive: true });
export const dataDir = path.join(scratch, `e2e-data-${process.env.ACC_E2E_RUN}`);
// Written by the global setup: two skills and one MCP server, so the library screens show the same on every machine.
export const PAIRED = path.join(scratch, `e2e-paired-${process.env.ACC_E2E_RUN}.json`);
// The server prints a one-time pairing link at start; the global setup reads it from here.
export const STARTUP_LOG = path.join(scratch, `e2e-server-${process.env.ACC_E2E_RUN}.log`);
export const LIBRARY = path.join(scratch, 'e2e-library');
const MISSING = (tool: string) => (process.platform === 'win32' ? ['C:', 'acc-e2e-missing', `${tool}.exe`].join('\\') : `/acc-e2e-missing/${tool}`);

export const baseURL = `http://127.0.0.1:${port}`;
const FIRST_START = /first start opens setup/;

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  // The server is shared and files run alphabetically, so the first-start test runs before any spec adds a project.
  projects: [
    { name: 'first-start', testMatch: 'app.spec.ts', grep: FIRST_START },
    { name: 'main', grepInvert: FIRST_START, dependencies: ['first-start'] },
  ],
  snapshotPathTemplate: '{snapshotDir}/{testFileDir}/{testFileName}-snapshots/{arg}{-snapshotSuffix}{ext}',
  use: {
    baseURL,
    channel: process.env.ACC_E2E_BROWSER_CHANNEL ?? 'chrome',
    trace: 'retain-on-failure',
    storageState: PAIRED,
  },
  webServer: {
    command: `node node_modules/vite/bin/vite.js build --config web/vite.config.ts && node server/src/main.ts > "${STARTUP_LOG}"`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ACC_PORT: String(port),
      // The developer's own .env never reaches the e2e server, so a run gives the same result in any checkout.
      ACC_ENV_FILE: path.join(dataDir, 'absent', '.env'),
      ACC_PROJECT_BUDGET_USD_PER_MONTH: '20',
      ACC_NO_OPEN: '1',
      ACC_UI_LANGUAGE: 'en',
      ACC_AGENT_SANDBOX: 'off', ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT: '1', ACC_AGENT_SANDBOX_UNATTENDED_REQUIRED_FROM: '2999-12-31', ACC_DATA_DIR: dataDir,
      ACC_PROJECTS_HOME: path.join(dataDir, 'projects-home'),
      // A runtime that cannot start: the failure path is real, and no test session spends money. The path is shown in the
      // error and so in a screenshot: it is the same on every machine and names no user or checkout.
      ACC_CLAUDE_PATH: MISSING('claude'),
      ACC_CODEX_PATH: MISSING('codex'),
      // Other runtimes installed on this machine would change the runtime lists under test.
      ACC_GEMINI: 'off',
      ACC_GROK: 'off',
      ACC_AGY: 'off',
      // The server's view of its own folder is read once: a run that rewrites a screenshot must not turn on the newer-version notice.
      ACC_UPDATE_CHECK_MS: '86400000',
      // Nothing of this machine's own skills or MCP configuration reaches the screens under test.
      ACC_SKILL_ROOTS: path.join(LIBRARY, 'skills'),
      ACC_PLUGIN_MANIFEST: path.join(LIBRARY, 'no-plugins.json'),
      ACC_CLAUDE_CONFIG: path.join(LIBRARY, 'claude.json'),
      ACC_MCP_CODEX_DISCOVERY: '0',
      ACC_AGENT_DISCOVER_LOCAL: '0',
      // The specs' fake services listen on loopback, which the egress guard refuses unless named.
      ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1,localhost',
      ACC_MCP_REGISTRY_URL: 'http://127.0.0.1:9',
      // Set but empty, so the checkout's own .env cannot start its services or reach its models in a test run.
      ACC_SERVICES: '',
      ACC_KNOWLEDGE_AUTO_INDEX: '0',
      // Each project would otherwise gain a daily digest schedule, which the schedule screens under test do not expect.
      ACC_AGILE_DIGEST_ENABLED: '0',
      ACC_MODEL_EMBEDDINGS_ADAPTER: '',
      ACC_MODEL_TRANSCRIPTION_ADAPTER: '',
      ACC_MODEL_OCR_ADAPTER: '',
      ACC_MODEL_CHAT_ADAPTER: '',
      // No cost reading of this machine's own sessions, and no document model download.
      ACC_COST_CLI: path.join(LIBRARY, 'no-ccusage.js'),
      ACC_CLAUDE_PROJECTS_DIR: path.join(LIBRARY, 'no-claude-projects'),
      ACC_CODEX_SESSIONS_DIR: path.join(LIBRARY, 'no-codex-sessions'),
      ACC_DOCUMENTS_EMBED_URL: 'http://127.0.0.1:9',
      ACC_DOCUMENTS_RERANK: '0',
      // The kit 2.0 fixture indexes 34 files; below the default 40 the map shows files, and the map tests are about parts.
      ACC_KNOWLEDGE_MAP_FILES_FIRST: '20',
    },
  },
});
