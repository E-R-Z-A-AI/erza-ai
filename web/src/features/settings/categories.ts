// Advanced lists every setting; grouped by what each controls, read from the first word of its .env name.
// The first category whose pattern matches wins, so the order matters; anything unmatched is under Other.
export interface Category { id: string; label: string; match: RegExp }

export const CATEGORIES: Category[] = [
  { id: 'sessions', label: 'Chats and runs', match: /^ACC_(SESSION|MAX|ATTENDED|UNATTENDED|LOOP|HANDOFF|TEAM|PLAN|TASK|PROMPT|EVENT|OUTPUT|STREAM|DEFAULT|OVERLAP|POINTER|CANCEL|PIPE)(_|$)/ },
  { id: 'agents', label: 'Agents', match: /^ACC_(AGENT|AGY|CLAUDE|CODEX|GEMINI|GROK|XAI|ACP|AUTO|LADDER|PERSONA|PROFILES?|EXECUTOR|DOCKER|PWSH)(_|$)/ },
  { id: 'models', label: 'Models, services and cost', match: /^ACC_(MODEL|PROVIDER|SERVICES?|ASSISTANT|COST|USAGE|TAXONOMY)(_|$)/ },
  { id: 'knowledge', label: 'Knowledge, documents and memory', match: /^ACC_(KNOWLEDGE|DOCUMENTS|MEMORY|CONTEXT|PERSONAL|ARTIFACT|DOCS)(_|$)/ },
  { id: 'skills', label: 'Skills, packs, MCP and the kit', match: /^ACC_(SKILL|PACKS?|MCP|KIT|EVIDENCE|HARNESS|PLUGIN|MERGED|DIAGNOSTIC|VERIFY|OPERATION|DRIFT|HEAD)(_|$)/ },
  { id: 'security', label: 'Approvals and security', match: /^ACC_(APPROVAL|DATA|DANGER|RISK|PROTECTED|UNTRUSTED|AUDIT|ISOLATION|SCAN|PROVENANCE|RESTORE|REMOTE|ALLOWED|VAULT|PAIRING|BROWSER)(_|$)/ },
  { id: 'voice', label: 'Voice', match: /^ACC_VOICE(_|$)/ },
  { id: 'home', label: 'Home, Inbox, schedules and notices', match: /^ACC_(HOME|INBOX|DASHBOARD|SCHEDULE|NOTIFY|WEEKLY|PROJECTS?|TRIAL|LIST|PAGE|FOLDER|FILE|PROBE)(_|$)/ },
  { id: 'computer', label: 'This computer and updates', match: /^ACC_(ERZA|UPDATE|BACKUP|AUTOSTART|NODE|DEV|USER|DOCTOR|SHUTDOWN|CLI|GIT|HOST|PORT|WEB|TOOLCHAIN|NO)(_|$)/ },
];
export const OTHER: Category = { id: 'other', label: 'Other', match: /./ };

export const categoryOf = (key: string): Category => CATEGORIES.find((c) => c.match.test(key)) ?? OTHER;
