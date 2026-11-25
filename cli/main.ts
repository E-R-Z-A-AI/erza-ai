import '../server/src/load-env.ts';
import { parseArgs } from 'node:util';
import { Api, CliError, EXIT } from './api.ts';
import { autostart } from './commands/autostart.ts';
import { backup, restore } from './commands/backup.ts';
import { doctor } from './commands/doctor.ts';
import { inbox } from './commands/inbox.ts';
import { knowledge } from './commands/knowledge.ts';
import { mcp } from './commands/mcp.ts';
import { memory } from './commands/memory.ts';
import { personal } from './commands/personal.ts';
import { projects } from './commands/projects.ts';
import { schedules } from './commands/schedules.ts';
import { settings } from './commands/settings.ts';
import { sessions } from './commands/sessions.ts';
import { skills } from './commands/skills.ts';
import { status } from './commands/status.ts';
import { stop } from './commands/stop.ts';
import { open } from './commands/open.ts';
import { restart, update } from './commands/update.ts';
import { UsageError, type Command, type Options } from './context.ts';
import { HELP } from './help.ts';

const COMMANDS: Record<string, Command> = { status, inbox, projects, skills, mcp, knowledge, memory, personal, schedules, settings, sessions, doctor, open, stop, update, restart, backup, restore, autostart };

async function run(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, wait: { type: 'boolean' },
      project: { type: 'string' }, home: { type: 'string' }, kind: { type: 'string' }, provider: { type: 'string' },
      mode: { type: 'string' }, prompt: { type: 'string' }, 'prompt-file': { type: 'string' },
      out: { type: 'string' }, full: { type: 'boolean' }, force: { type: 'boolean' }, 'no-launch': { type: 'boolean' }, device: { type: 'boolean' },
    },
  });
  const [name, ...args] = positionals;
  if (values.help || !name || name === 'help') { console.log(HELP); return EXIT.ok; }
  const command = COMMANDS[name];
  if (!command) throw new UsageError(`Unknown command '${name}'.`);
  const opts: Options = values;
  const emit = (data: unknown, text: string) => console.log(opts.json ? JSON.stringify(data, null, 2) : text);
  let api: Api;
  try { api = new Api(); } catch (error) { throw new CliError(`ERZA's settings are not valid: ${(error as Error).message}. Fix it in .env (or the environment).`); }
  return command({ api, opts, args, emit });
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  if (error instanceof CliError) { console.error(error.message); process.exitCode = error.code; }
  else if (error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) { console.error(`${(error as Error).message}\nRun 'erza help' for usage.`); process.exitCode = EXIT.error; }
  else throw error;
}
