// Writes docs/configuration.md from server/src/shared/config.ts, server/src/shared/config/*.ts and server/src/shared/config-keys.json.
// Run: node scripts/gen-config-doc.ts            (writes the file)
//      node scripts/gen-config-doc.ts --check    (exit 1 when the file is out of date)
import fs from 'node:fs';
import path from 'node:path';
import { MODEL_CATEGORIES } from '../contracts/api.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const CONFIG_SOURCE = path.join(ROOT, 'server', 'src', 'shared', 'config.ts');
export const CONFIG_DIR = path.join(ROOT, 'server', 'src', 'shared', 'config');
export const DESCRIPTIONS = path.join(ROOT, 'server', 'src', 'shared', 'config-keys.json');
export const CONFIG_DOC = path.join(ROOT, 'docs', 'configuration.md');
export const MODEL_TEMPLATE = 'ACC_MODEL_<CATEGORY>_';

interface Key { name: string; fallback: string }

// First match wins, so a narrower prefix sits before a wider one.
const GROUPS: [string, string[]][] = [
  ['Address, data folder and start', ['PORT', 'HOST', 'DATA_DIR', 'WEB_DIST', 'DOCS_DIR', 'ALLOWED_ORIGINS', 'DEV_PORT', 'CLI_POLL_MS', 'SHUTDOWN_GRACE_MS', 'PAIRING_', 'BROWSER_SESSION']],
  ['Backups, updates, autostart and local services', ['NO_OPEN', 'SERVICE', 'BACKUP_', 'AUTOSTART_', 'DOCTOR_', 'UPDATE_']],
  ['Phone access (Tailscale)', ['REMOTE_']],
  ['MCP connections', ['MCP_', 'CLAUDE_CONFIG', 'USER_']],
  ['Runtimes and agent profiles', ['PWSH', 'GIT', 'CLAUDE_', 'CODEX_', 'GEMINI', 'GROK', 'XAI_', 'DOCKER_', 'AGY', 'AGENT_ENV_', 'AGENT_KEYS_', 'AGENT_MODELS', 'AGENT_PROBE', 'AGENT_SANDBOX', 'AGENT_PROFILE', 'AGENT_FIELD', 'NODE_PATH', 'ERZA_TOOLS_SERVER', 'AGENT_TOOL_', 'AGENT_DISCOVER', 'AGENT_LOCAL']],
  ['Auto and new chats', ['AUTO_', 'ROUTING_', 'DEFAULT_AGENT', 'DEFAULT_MODE']],
  ['Sessions, approvals and evidence', ['APPROVAL', 'DANGER_', 'UNATTENDED_', 'ATTENDED_', 'SESSION_', 'MAX_RUNNING', 'PROMPT_', 'EVENT_', 'CANCEL_', 'PIPE_GRACE', 'HANDOFF_', 'ISOLATION_', 'EXECUTOR_', 'RESTORE_', 'TEAM_', 'EVIDENCE_']],
  ['Harness and kit', ['KIT_', 'LADDER_', 'HARNESS_', 'DIAGNOSTIC', 'VERIFY', 'OPERATION', 'OUTPUT_LIMIT', 'LIST_OUTPUT', 'FILE_LIMIT', 'PROBE_TIMEOUT', 'TOOLCHAIN', 'GIT_CACHE', 'STREAM_PING']],
  ['Projects, Home and Dashboard', ['PROJECT', 'PERSONAL_', 'FOLDER_LIST', 'CONTEXT_ITEM', 'PAGE_SIZE', 'HOME_', 'DASHBOARD_', 'TRIAL']],
  ['Memory', ['MEMORY_']],
  ['Skills, packs and merging', ['SKILL_', 'PLUGIN_MANIFEST', 'MERGED_SKILLS', 'PACK_', 'PACKS_', 'OVERLAP_']],
  ['Knowledge and artifacts', ['KNOWLEDGE_', 'ARTIFACT_', 'PROVENANCE_']],
  ['Models, providers and voice', ['MODEL_', 'PROVIDER_', 'VOICE_']],
  ['Ask ERZA', ['ASSISTANT_']],
  ['Activity and schedules', ['AUDIT_', 'SCHEDULE_']],
];

const tidy = (raw: string): string => {
  let v = raw.trim().replace(/[,;]$/, '');
  const listed = /^'([^']*)'\)\.split/.exec(v);
  if (listed) return listed[1].split(',').join(', ') || '(empty)';
  // list(env.X ?? 'a,b'): the closing parenthesis belongs to the call.
  const inList = /^'([^']*)'\)$/.exec(v);
  if (inList) return inList[1].split(',').join(', ') || '(empty)';
  v = v.replace(/\)\.(split|map|filter).*$/, '').replace(/,$/, '');
  if (/^-?[\d_.]+$/.test(v)) return v.replaceAll('_', '');
  if (/^'[^']*'$/.test(v)) return v.slice(1, -1) || '(empty)';
  if (v === 'null' || v === "''") return '(not set)';
  if (v.startsWith('[') || v === '') return '(built in)';
  let m = /^path\.join\(dataDir, '([^']+)'\)$/.exec(v);
  if (m) return `${m[1]} in the data folder`;
  m = /^path\.resolve\(import\.meta\.dirname, '([^']+)'\)$/.exec(v);
  if (m) return path.relative(ROOT, path.resolve(CONFIG_DIR, m[1])).replaceAll('\\', '/') || '.';
  m = /^path\.join\(os\.homedir\(\), (.+)\)$/.exec(v);
  if (m) return `~/${[...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).join('/')}`;
  if (v === 'process.execPath') return 'the Node.js running ERZA';
  if (v === 'defaultDataDir()') return '%LOCALAPPDATA%\\agent-command-center';
  return v;
};

// Every ACC_* the config reads, with the default as written in the source.
const configSource = (): string => [CONFIG_SOURCE, ...fs.readdirSync(CONFIG_DIR).sort().map((f) => path.join(CONFIG_DIR, f))].map((f) => fs.readFileSync(f, 'utf8')).join('\n');

export function readKeys(source = configSource()): Key[] {
  const keys = new Map<string, string>();
  const add = (name: string, fallback: string) => { if (!keys.has(name)) keys.set(name, fallback); };
  for (const line of source.split('\n')) {
    for (const m of line.matchAll(/(?:int|fraction)\(env, '(ACC_[A-Z0-9_]+)', ([^)]+)\)/g)) add(m[1], tidy(m[2]));
    for (const m of line.matchAll(/env\.(ACC_[A-Z0-9_]+)/g)) {
      const after = line.slice(m.index + m[0].length);
      if (/^\s*!== '0'/.test(after)) add(m[1], 'on (0 turns it off)');
      else if (/^\s*=== '1'/.test(after)) add(m[1], 'off (1 turns it on)');
      else if (/^ (\?\?|\|\|) /.test(after)) add(m[1], tidy(after.slice(4)));
      else add(m[1], '(not set)');
    }
    for (const m of line.matchAll(/flag\(env, '(ACC_[A-Z0-9_]+)', (true|false)\)/g)) add(m[1], m[2] === 'true' ? 'on (0 turns it off)' : 'off (1 turns it on)');
    for (const m of line.matchAll(/'(ACC_[A-Z0-9_]+)'/g)) add(m[1], '(not set)');
  }
  for (const m of source.matchAll(/name\('([A-Z_]+)'\)/g)) add(`${MODEL_TEMPLATE}${m[1]}`, '(not set)');
  for (const m of source.matchAll(/key\('([A-Z_]+)'\)/g)) add(`ACC_SERVICE_<NAME>_${m[1]}`, '(not set)');
  return [...keys].map(([name, fallback]) => ({ name, fallback }));
}

const groupOf = (name: string) => GROUPS.find(([, prefixes]) => prefixes.some((p) => name.slice('ACC_'.length).startsWith(p)))?.[0] ?? 'Other';
const cell = (s: string) => s.replaceAll('|', '\\|').replaceAll('\n', ' ');

export function configDoc(keys = readKeys(), descriptions: Record<string, string | { default?: string; text: string }> = JSON.parse(fs.readFileSync(DESCRIPTIONS, 'utf8'))): string {
  const out = [
    '# Configuration',
    '',
    'Every setting is optional. ERZA reads them from the environment it starts in; `npm start` also reads a `.env` file in the ERZA folder (`npm run setup` makes one from `.env.example`; a variable already set in the environment wins). Settings typed on a screen (Settings, Models, Providers, Agents) are kept in the data folder and win over the environment.',
    '',
    '> This page is generated from `server/src/shared/config.ts` by `node scripts/gen-config-doc.ts`. Edit the descriptions in `server/src/shared/config-keys.json`, not this file.',
    '',
    `Model services use one pattern per category: replace \`<CATEGORY>\` with ${MODEL_CATEGORIES.map((c) => `\`${c.toUpperCase()}\``).join(', ')}. Sizes are in bytes or characters, times in milliseconds, unless the name says otherwise.`,
    '',
    'The web interface has its own tunables (refresh intervals, list sizes, animation): change them on the Settings screen, which keeps them in the browser, or set the `VITE_ACC_*` names listed in `web/src/shared/settings.ts` in `web/.env` before `npm run build`.',
  ];
  for (const [group] of [...GROUPS, ['Other', []] as [string, string[]]]) {
    const inGroup = keys.filter((k) => groupOf(k.name) === group).sort((a, b) => a.name.localeCompare(b.name));
    if (!inGroup.length) continue;
    out.push('', `## ${group}`, '', '| Setting | Default | What it does |', '|---|---|---|');
    for (const k of inGroup) {
      const d = descriptions[k.name];
      const text = typeof d === 'string' ? d : d?.text ?? '';
      const fallback = typeof d === 'object' && d.default ? d.default : k.fallback;
      const prose = /^\(.*\)$|^(on|off) \(/.test(fallback) || (fallback.includes(' ') && !/[*\\%]/.test(fallback));
      const shown = prose ? fallback : `\`${fallback}\``;
      out.push(`| \`${k.name}\` | ${cell(shown)} | ${cell(text)} |`);
    }
  }
  return `${out.join('\n')}\n`;
}

if (import.meta.main) {
  const doc = configDoc();
  const missing = readKeys().filter((k) => !(k.name in JSON.parse(fs.readFileSync(DESCRIPTIONS, 'utf8')))).map((k) => k.name);
  if (missing.length) console.warn(`No description yet for: ${missing.join(', ')}`);
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(CONFIG_DOC) ? fs.readFileSync(CONFIG_DOC, 'utf8') : '';
    if (current.replace(/\r\n/g, '\n') !== doc) { console.error('docs/configuration.md is out of date: run node scripts/gen-config-doc.ts'); process.exit(1); }
  } else {
    fs.writeFileSync(CONFIG_DOC, doc);
    console.log(`Wrote ${path.relative(ROOT, CONFIG_DOC)}`);
  }
}
