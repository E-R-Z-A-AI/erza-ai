// The next step for a runtime error the person can act on; null when nothing more specific than retrying is known.
const HELP: [RegExp, string][] = [
  [/exceeds the available context|context (size|length|window)|too many tokens|maximum context/i, "The model's context is too small for this request. Pick a model with a larger context, or raise the local Ollama context size in Settings."],
  [/not (logged|signed) in|401|unauthori[sz]ed|invalid api key|authentication/i, 'The agent is not signed in. Sign in again (Agents says how), then send the message again.'],
  [/rate.?limit|429|usage limit|quota/i, "The service's limit was reached. Wait for it to reset, or switch to another agent below and send the message again."],
  [/ECONNREFUSED|fetch failed|connect(ion)? (refused|error)|ENOTFOUND|socket hang up/i, 'The model server did not answer. Start it (for Ollama: ollama serve) and send the message again.'],
  [/ENOENT|not found on PATH|executable was not found/i, "The agent's program was not found. Install it or point ERZA at it in Settings."],
];

export const failureHelp = (text: string): string | null => HELP.find(([re]) => re.test(text))?.[1] ?? null;
