import { anywhere, readTargetPatterns, writeTargetPatterns } from './protected-patterns.ts';
import { SANDBOXED_SHELL_DENY } from './sandbox-shell.ts';

export interface GeminiFloor { protectedPaths: string[]; writeOnly: string[]; dataDir: string; insensitive: boolean }

// Tools that leave the computer or run arbitrary programs: a headless run cannot ask about them, so they are not offered.
const WEB_TOOLS = ['web_fetch', 'google_web_search'];
const SHELL_TOOL = 'run_shell_command';
const WRITE_TOOLS = ['write_file', 'replace'];
const READ_TOOLS = ['read_file', 'read_many_files', 'list_directory', 'glob', 'search_file_content', 'grep_search'];
const TOP = 999;

const quoted = (names: string[]) => `[${names.map((n) => `"${n}"`).join(', ')}]`;
// A TOML literal string cannot hold a single quote; a dot there only widens the match.
const literal = (pattern: string) => `'${pattern.replace(/'/g, '.')}'`;

function rule(tools: string[], decision: 'deny', message: string, pattern?: string): string {
  return ['[[rule]]', `toolName = ${tools.length === 1 ? `"${tools[0]}"` : quoted(tools)}`, ...(pattern ? [`argsPattern = ${literal(pattern)}`] : []), `decision = "${decision}"`, `priority = ${TOP}`, `denyMessage = "${message}"`, ''].join('\n');
}

const shellDeny = (): string => rule([SHELL_TOOL], 'deny', 'ERZA does not let a sandboxed command send data or work out of the project.').replace('decision', `commandPrefix = ${quoted(SANDBOXED_SHELL_DENY)}\ndecision`);
const shellAllow = (): string => `[[rule]]\ntoolName = "${SHELL_TOOL}"\ndecision = "allow"\npriority = 500\n`;

// An admin policy outranks the person's own and the project's, so none of them can allow again what ERZA refuses.
export function geminiPolicy(floor: GeminiFloor, shell = false): string {
  const writes = writeTargetPatterns([...floor.protectedPaths, floor.dataDir], 'file_path', floor.insensitive);
  return [
    rule(shell ? WEB_TOOLS : [SHELL_TOOL, ...WEB_TOOLS], 'deny', 'ERZA does not offer this tool in a run that cannot ask.'),
    ...(shell ? [shellDeny(), shellAllow()] : []),
    ...writes.map((p) => rule(WRITE_TOOLS, 'deny', 'ERZA never lets an agent write to this place.', p)),
    ...readTargetPatterns(floor.protectedPaths.filter((e) => !floor.writeOnly.includes(e)), floor.insensitive).map((p) => rule(READ_TOOLS, 'deny', 'ERZA never lets an agent read the keys and sign-ins kept here.', p)),
    rule(READ_TOOLS, 'deny', "ERZA's own data folder is never read by an agent.", anywhere(floor.dataDir, floor.insensitive)),
  ].join('\n');
}

// System settings override the person's and the project's, so a yolo default or a remembered approval from them cannot apply.
export function geminiSystemSettings(shell = false): Record<string, unknown> {
  return {
    general: { defaultApprovalMode: 'default' },
    security: { disableYoloMode: true, disableAlwaysAllow: true, enablePermanentToolApproval: false, autoAddToPolicyByDefault: false },
    tools: { exclude: shell ? WEB_TOOLS : [SHELL_TOOL, ...WEB_TOOLS] },
  };
}
