import os from 'node:os';
import path from 'node:path';
import { type RunCeiling, type RiskTier, APPROVAL_RULES, type ApprovalRule, type EffortProfile } from '../../../../contracts/api.ts';
import { choice, int, fraction, optionalInt, list, type ConfigContext } from './parse.ts';
import { personaSkillsDirOf } from './personas.ts';
import { browserLiveDirOf, browserProfilesDirOf } from './browser.ts';

export interface PolicyConfig {
  diagnosticTimeoutMs: number;
  verifyTimeoutMs: number;
  approvalTimeoutMs: number;
  questionTimeoutMs: number;
  guardBreakerRefusals: number;
  permissionsTestPerMinute: number;
  defaultApprovalPolicy: Record<RiskTier, ApprovalRule>;
  dangerCheckMaxChars: number;
  dangerCheckParseChars: number;
  dangerCheckDataChars: number;
  dangerSoftWalkEntries: number;
  approvalSuggestDays: number;
  approvalSuggestMin: number;
  approvalSuggestSessions: number;
  approvalRuleLimit: number;
  approvalRuleChars: number;
  unattendedCeiling: RunCeiling;
  attendedCeiling: RunCeiling;
  effortProfiles: EffortProfile[];
  effortByKind: Record<string, string>;
  effortProfileDefault: string;
  protectedPaths: string[];
  // The person's sign-ins and keys in the home folder; protected from writes, and denied to a sandboxed agent for reads too.
  homeSecretPaths: string[];
  // Protected from writes but not secret: reading them does not make a session's later sends suspect.
  writeOnlyProtected: string[];
  scopedReadOnlyCommands: string[];
}

const READ_ONLY_COMMANDS = [
  'cat', 'head', 'tail', 'less', 'ls', 'dir', 'tree!-o', 'pwd', 'echo', 'wc', 'grep', 'findstr', 'which', 'where', 'stat', 'file!-C+--compile*', 'diff', 'type',
  'rg!--pre*+--hostname-bin*+-z+--search-zip', 'find!-delete+-exec+-execdir+-ok+-okdir+-fprint*+-fls',
  'git:status|log|diff|show|branch|rev-parse|ls-files|blame|grep!-d+-D+-m+-M+-c+-C+-u+-f+-O+--output*+--ext-diff+--textconv+--delete*+--move*+--copy*+--set-upstream*+--unset-upstream*+--edit-description+--force*',
  'sed!-i+--in-place*+-f+--file*+-s', 'sort!-o+--output*+--compress-program*', 'uniq#1', 'cut', 'tr',
  'get-content', 'gc', 'get-childitem', 'gci', 'get-item', 'gi', 'select-string', 'sls', 'test-path',
];

export function policyConfig(env: NodeJS.ProcessEnv, { dataDir, effortProfiles }: ConfigContext): PolicyConfig {
  const homeSecretPaths = ['.ssh', '.aws', '.azure', path.join('.config', 'gcloud'), path.join('.config', 'gh'), path.join('AppData', 'Roaming', 'GitHub CLI'), path.join('.config', 'git', 'credentials'), '.git-credentials', '.gnupg', path.join('.claude', '.credentials.json'), path.join('.codex', 'auth.json'), path.join('.gemini', 'oauth_creds.json'), path.join('.gemini', 'antigravity-cli', 'settings.json'), path.join('.grok', 'auth.json'), '.kube', path.join('.docker', 'config.json'), path.join('.cargo', 'credentials.toml'), path.join('.cargo', 'credentials'), path.join('.m2', 'settings.xml'), path.join('.m2', 'settings-security.xml'), path.join('.gradle', 'gradle.properties')].map((p) => path.join(os.homedir(), p));
  return {
    diagnosticTimeoutMs: int(env, 'ACC_DIAGNOSTIC_TIMEOUT_MS', 180_000),
    verifyTimeoutMs: int(env, 'ACC_VERIFY_TIMEOUT_MS', 1_800_000),
    approvalTimeoutMs: int(env, 'ACC_APPROVAL_TIMEOUT_MS', 600_000),
    questionTimeoutMs: int(env, 'ACC_QUESTION_TIMEOUT_MS', 14_400_000),
    guardBreakerRefusals: int(env, 'ACC_GUARD_BREAKER_REFUSALS', 5, 0),
    permissionsTestPerMinute: int(env, 'ACC_PERMISSIONS_TEST_PER_MINUTE', 30, 1),
    defaultApprovalPolicy: {
      read: choice(env, 'ACC_APPROVAL_DEFAULT_READ', APPROVAL_RULES, 'ask'),
      write: choice(env, 'ACC_APPROVAL_DEFAULT_WRITE', APPROVAL_RULES, 'ask'),
      shell: choice(env, 'ACC_APPROVAL_DEFAULT_SHELL', APPROVAL_RULES, 'ask'),
      network: choice(env, 'ACC_APPROVAL_DEFAULT_NETWORK', APPROVAL_RULES, 'ask'),
      external: choice(env, 'ACC_APPROVAL_DEFAULT_EXTERNAL', APPROVAL_RULES, 'ask'),
    },
    dangerCheckMaxChars: int(env, 'ACC_DANGER_CHECK_MAX_CHARS', 10_000),
    dangerCheckParseChars: int(env, 'ACC_DANGER_CHECK_PARSE_CHARS', 50_000),
    dangerCheckDataChars: int(env, 'ACC_DANGER_CHECK_DATA_CHARS', 100_000, 0),
    dangerSoftWalkEntries: int(env, 'ACC_DANGER_SOFT_WALK_ENTRIES', 10_000),
    approvalSuggestDays: int(env, 'ACC_APPROVAL_SUGGEST_DAYS', 30),
    approvalSuggestMin: int(env, 'ACC_APPROVAL_SUGGEST_MIN', 2),
    approvalSuggestSessions: int(env, 'ACC_APPROVAL_SUGGEST_SESSIONS', 1),
    approvalRuleLimit: int(env, 'ACC_APPROVAL_RULE_LIMIT', 100),
    approvalRuleChars: int(env, 'ACC_APPROVAL_RULE_CHARS', 200),
    // Scheduled runs and team members; 0 dollars turns the spending limit off.
    unattendedCeiling: {
      minutes: int(env, 'ACC_UNATTENDED_MAX_MINUTES', 30),
      turns: int(env, 'ACC_UNATTENDED_MAX_TURNS', 50),
      budgetUsd: fraction(env, 'ACC_UNATTENDED_MAX_BUDGET_USD', 5) || null,
    },
    // The person is watching and can stop it, so nothing is set unless asked for.
    attendedCeiling: {
      minutes: optionalInt(env, 'ACC_ATTENDED_MAX_MINUTES'),
      turns: optionalInt(env, 'ACC_ATTENDED_MAX_TURNS'),
      budgetUsd: fraction(env, 'ACC_ATTENDED_MAX_BUDGET_USD', 0) || null,
    },
    effortProfiles,
    effortByKind: Object.fromEntries(list(env.ACC_PROFILE_BY_KIND ?? 'question=light,summary=light,write=light,research=standard,change=standard,plan=planner,review=deep,risky=deep,unknown=standard').map((pair) => { const [k, v] = pair.split('=').map((x) => x.trim()); if (!k || !v || !effortProfiles.some((p) => p.id === v)) throw new Error(`ACC_PROFILE_BY_KIND must be kind=profile pairs naming profiles in ACC_PROFILES, got '${pair}'`); return [k, v]; })),
    effortProfileDefault: (() => { const id = env.ACC_PROFILE_DEFAULT?.trim() ?? ''; if (id && !effortProfiles.some((p) => p.id === id)) throw new Error('ACC_PROFILE_DEFAULT names no profile in ACC_PROFILES: ' + id); return id; })(),
    // A write to any of these always goes to the person; a name without a slash matches that file name anywhere.
    protectedPaths: [
      ...homeSecretPaths,
      '.env', '.env.*', '!.env.example', '!.env.sample', '!.env.template', dataDir,
      // Named again although inside the data folder: the agent browser's live profiles hold the person's cookies.
      browserLiveDirOf(dataDir), browserProfilesDirOf(dataDir),
      // The copies of personas' own skills a session reads; only ERZA rewrites them.
      personaSkillsDirOf(env, dataDir),
      // A git hook runs on the next commit and the repo config can point at another remote or helper.
      path.join('.git', 'hooks'), path.join('.git', 'config'),
      // The kit runner a project is trusted to call must not be rewritten by the agent calling it.
      path.join('.claude', 'scripts'),
      '*.pem', '*.p12', '*.pfx', 'id_rsa', 'id_ecdsa', 'id_ed25519', '*.kdbx', '.npmrc', '.pypirc', '.netrc', '_netrc', '.pgpass',
      ...list(env.ACC_PROTECTED_PATHS),
    ],
    homeSecretPaths,
    writeOnlyProtected: [path.join('.claude', 'scripts')],
    scopedReadOnlyCommands: env.ACC_SCOPED_READONLY_COMMANDS ? list(env.ACC_SCOPED_READONLY_COMMANDS) : READ_ONLY_COMMANDS,
  };
}
