import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { isActiveSession, type AgentSessionLine, type AgentSessionSearchResponse, type AgentImpactResponse, type AgentOutlineResponse, type AgentMemoryResponse, type AgentOcrResponse, type AgentRelatedResponse, type AgentTranscribeResponse, type KnowledgeSearchResponse, type HandoffRecordResponse, type TeamResponse, type TeamTask, type TeamTaskResult } from '../contracts/api.ts';
import { loadConfig, PERSONAL_ENV, PROJECT_ID_ENV, TEAM_LEAD_ENV, TEAM_TOOLS_ENV } from '../server/src/shared/config.ts';
import { TOKEN_HEADER } from '../server/src/shared/security.ts';
import { bridgeToken } from './bridge-token.ts';
import { fenceUntrusted, withUntrustedNotice } from '../server/src/shared/untrusted.ts';
import { registerPersonalTools } from './personal-tools.ts';
import { registerActionTools } from './action-tools.ts';
import { registerBrowserTools } from './browser-tools.ts';

const config = loadConfig();
const projectId = process.env[PROJECT_ID_ENV] ?? '';
const leadId = process.env[TEAM_LEAD_ENV] ?? '';
const teamTools = (process.env[TEAM_TOOLS_ENV] ?? 'delegate').split(',');
// The bridge refuses the personal tools for any other session; the flag only keeps them out of a project session's tool list.
const personal = process.env[PERSONAL_ENV] === '1';

async function bridge<T>(tool: string, body: unknown): Promise<T> {
  if (!projectId) throw new Error(`ERZA did not say which project this belongs to (${PROJECT_ID_ENV} is not set). These tools need a project: start the session from a project in ERZA, or for a workflow set "Runs in project" in its settings.`);
  let token: string;
  try { token = bridgeToken(config.dataDir); } catch {
    throw new Error('ERZA is not running, so its tools are unavailable right now.');
  }
  const base = `http://${config.host}:${config.port}`;
  let res: Response;
  try {
    res = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/tools/${tool}`, { method: 'POST', headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error(`ERZA is not reachable at ${base}.`);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? `ERZA answered ${res.status}.`);
  return data as T;
}

async function answer(work: () => Promise<string>): Promise<CallToolResult> {
  try { return { content: [{ type: 'text', text: withUntrustedNotice(await work()) }] }; } catch (error) {
    return { content: [{ type: 'text', text: (error as Error).message }], isError: true };
  }
}

const outside = (text: string, source: string) => fenceUntrusted(text, source, config.untrustedLabelChars);
const clock = (ms: number) => `${String(Math.floor(ms / 60_000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const cut = (truncated: boolean) => (truncated ? '\n\n[Cut at ERZA\'s output limit.]' : '');
const readOnly = { readOnlyHint: true, openWorldHint: false };
const filePath = (example: string) => z.string().min(1).describe(`The file's path relative to the project folder, for example "${example}".`);

const server = new McpServer({ name: 'erza-tools', version: '1.0.0' });

server.registerTool('knowledge_search', {
  title: 'Search the project\'s files',
  description: 'Search every readable file in this project (text, Markdown, PDF, Office documents) through ERZA\'s index and get the best passages with their file and location. Prefer this over opening or grepping many files when you are looking for where something is said; then read only the files it points to.',
  inputSchema: { query: z.string().min(1).describe('Words to look for.'), limit: z.number().int().positive().optional().describe('How many passages at most.') },
  annotations: readOnly,
}, ({ query, limit }) => answer(async () => {
  const r = await bridge<KnowledgeSearchResponse>('knowledge-search', { query, limit });
  if (!r.hits.length) return `Nothing in the project matches "${r.query}" (${r.index.files} files indexed).`;
  const hits = r.hits.map((h) => `- ${h.path}${h.location ? ` (${h.location})` : ''}:\n${outside(h.snippet.replace(/\s+/g, ' '), h.path)}`);
  return [`${r.hits.length} of ${r.total} matching passages for "${r.query}":`, ...hits].join('\n');
}));

const KIND = { meaning: 'close in meaning', entity: 'shares a rare name, tag or date (heuristic)' };
const direction = (n: { kind: string; from: string }, file: string, out: string, back: string) => (n.from === file ? out : back);

if (!personal) server.registerTool('related_files', {
  title: 'Find files related to a file',
  description: 'List the files in this project linked to one file in ERZA\'s knowledge map: files it links to or that link to it, files close to it in meaning (when embeddings are set up in ERZA), and files sharing a rare name, tag, date or amount. Use it to find what else to read about a file before opening many files.',
  inputSchema: { path: filePath('docs/plan.md') },
  annotations: readOnly,
}, ({ path: file }) => answer(async () => {
  const r = await bridge<AgentRelatedResponse>('related-files', { path: file });
  if (!r.found) return `${r.path} is not in ERZA's index of this project (it may be new, unreadable or excluded).`;
  const meaning = r.semantic?.vectors ? '' : '\n\nLinks by meaning are off: no embedding service is set up in ERZA, or its vectors are not built yet.';
  if (!r.neighbours.length) return `No file is linked to ${r.path}.${meaning}`;
  const lines = r.neighbours.map((n) => `- ${n.path}: ${n.kind === 'link' ? direction(n, r.path, 'linked from it', 'links to it') : n.kind === 'imports' ? direction(n, r.path, 'imported or used by it', 'imports or uses it') : KIND[n.kind]}${n.kind === 'meaning' ? ` (similarity ${n.weight})` : ''}${n.via.length ? ` — ${n.via.join(', ')}` : ''}`);
  return [`Files related to ${r.path}:`, ...lines].join('\n') + meaning;
}));

if (!personal) server.registerTool('impact', {
  title: 'See what a change to a file touches',
  description: 'For one file in this project: the files that depend on it (import, use or link to it, then their dependents, a few levels deep) and the files it depends on, from ERZA\'s static import and link map; for projects with the Agent Harness Kit also the kit scopes that own it. Read-only. Use it before changing a file to know what else to read and check.',
  inputSchema: { path: filePath('server/src/app.ts') },
  annotations: readOnly,
}, ({ path: file }) => answer(async () => {
  const r = await bridge<AgentImpactResponse>('impact', { path: file });
  if (!r.found) return `${r.path} is not in ERZA's index of this project (it may be new, unreadable or excluded).`;
  const list = (files: AgentImpactResponse['dependents']) => (files.length ? files.map((f) => `- ${f.path} (${f.depth === 1 ? 'direct' : `${f.depth} steps`}, ${f.kind})`).join('\n') : '- none found');
  const scopes = r.scopes === null ? 'No generated kit index in this project.' : r.scopes.length ? r.scopes.map((s) => `- ${s.id}${s.kind ? ` (${s.kind})` : ''}${s.dependsOn.length ? `, depends on ${s.dependsOn.join(', ')}` : ''}`).join('\n') : 'No kit scope owns it.';
  return [`Depends on ${r.path}:\n${list(r.dependents)}`, `${r.path} depends on:\n${list(r.dependencies)}`, `Kit scopes:\n${scopes}`].join('\n\n') + cut(r.truncated) + '\n\nStatic reading only: calls made through reflection, dependency injection or strings are not seen.';
}));

if (!personal) server.registerTool('file_outline', {
  title: 'See the outline of a file',
  description: 'The functions, classes, types and other symbols of one file in this project with their line numbers, plus its size and line count, from the index ERZA keeps. Use it before opening a large code file: look at the outline, then read only the lines you need. Read-only.',
  inputSchema: { path: filePath('src/app.ts') },
  annotations: readOnly,
}, ({ path: file }) => answer(async () => {
  const r = await bridge<AgentOutlineResponse>('file-outline', { path: file });
  if (!r.found) return `${r.path} is not in ERZA's index of this project (it may be new, unreadable or excluded).`;
  const size = `${r.path}: ${r.bytes} bytes${r.lines === null ? '' : `, ${r.lines} lines`}.`;
  if (!r.symbols.length) return `${size} ${r.outlined ? 'No symbols found.' : 'ERZA does not outline this kind of file.'}`;
  return [size, ...r.symbols.map((s) => `- line ${s.line}: ${s.kind} ${s.name}`)].join('\n');
}));

server.registerTool('transcribe_file', {
  title: 'Transcribe an audio or video file',
  description: 'Turn a recording in this project into text with timestamps, using the transcription service set up in ERZA. Always use this for audio and video instead of trying to read the file yourself.',
  inputSchema: { path: filePath('recordings/call.m4a') },
  annotations: readOnly,
}, ({ path: file }) => answer(async () => {
  const r = await bridge<AgentTranscribeResponse>('transcribe', { path: file });
  const body = r.segments.length ? r.segments.map((s) => `[${clock(s.startMs)}–${clock(s.endMs)}]${s.speaker ? ` ${s.speaker}:` : ''} ${s.text}`).join('\n') : r.text;
  return `Transcript of ${r.path} (by ${r.service}):\n\n${outside(body, `transcript of ${r.path}`)}${cut(r.truncated)}`;
}));

server.registerTool('ocr_file', {
  title: 'Read a scanned document or image',
  description: 'Turn a PDF, scan or image in this project into Markdown, using the OCR service set up in ERZA. Prefer this over reading page images yourself, above all for long documents.',
  inputSchema: { path: filePath('scans/contract.pdf') },
  annotations: readOnly,
}, ({ path: file }) => answer(async () => {
  const r = await bridge<AgentOcrResponse>('ocr', { path: file });
  return `Text of ${r.path} (by ${r.service}):\n\n${outside(r.markdown, `OCR of ${r.path}`)}${cut(r.truncated)}`;
}));

server.registerTool('recall_memory', {
  title: 'Recall what the person asked ERZA to remember',
  description: 'Read the person\'s profile and the notes they asked ERZA to remember for this project, the same ones given at the start of the session. Use it when that context has scrolled out of view. Read-only: it cannot save anything.',
  annotations: readOnly,
}, () => answer(async () => {
  const r = await bridge<AgentMemoryResponse>('memory-recall', {});
  if (r.withheld) return `The person has ${r.withheld === 'paused' ? 'paused memory' : 'excluded this project from memory'}; nothing is shared.`;
  const parts = [r.identity ? `About the person:\n${r.identity}` : '', r.entries.length ? `They asked you to remember:\n${r.entries.map((e) => `- ${e.kind}, ${e.createdAt.slice(0, 10)}: ${e.text}`).join('\n')}` : ''].filter(Boolean);
  return parts.join('\n\n') || 'Nothing is remembered for this project.';
}));

server.registerTool('record_decision', {
  title: 'Keep a decision word for word',
  description: 'Keep a decision the person settled, word for word, in this session\'s handoff record; a fresh session reads it first. Not for progress notes. Writes only to ERZA\'s record.',
  inputSchema: { text: z.string().min(1).describe('The decision as agreed.'), why: z.string().optional().describe('Its reason, if given.') },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
}, ({ text, why }) => answer(async () => {
  const r = await bridge<HandoffRecordResponse>('record-decision', { text, why });
  return `Kept in handoff record ${r.record?.id ?? ''}: ${r.record?.decisions.length ?? 0} decision(s) in it now.`;
}));

const said = (l: AgentSessionLine) => `[${l.seq}] ${l.who === 'person' ? 'person' : 'agent'}, ${l.at.slice(0, 16).replace('T', ' ')}: ${l.text}`;
const conversationLabel = (c: { title: string; sessionId: string; projectName: string }) => `past conversation "${c.title}" (${c.sessionId}) in ${c.projectName || 'a removed project'}`;

server.registerTool('session_search', {
  title: 'Search past conversations',
  description: 'Search what the person and earlier agent sessions said in this project\'s past conversations (requests and replies, not tool output), or read part of one conversation. Use it to find an earlier decision or explanation instead of asking the person again. With query: matching passages, each with its conversation id, title, date, message position and the lines around it. With sessionId (and optionally seq): that stretch of the conversation. Read-only.',
  inputSchema: {
    query: z.string().optional().describe('Words to look for; put an exact phrase in double quotes.'),
    sessionId: z.string().optional().describe('A conversation id from an earlier result, to read that conversation instead of searching.'),
    seq: z.number().int().nonnegative().optional().describe('With sessionId: the message position to centre on, from an earlier result.'),
    allProjects: z.boolean().optional().describe('Search or read the conversations of all the person\'s projects, not just this one. Only the personal space may ask; a project session is refused. Projects excluded from memory are never included.'),
    limit: z.number().int().positive().optional().describe('How many passages at most.'),
  },
  annotations: readOnly,
}, (args) => answer(async () => {
  const r = await bridge<AgentSessionSearchResponse>('session-search', args);
  if (r.withheld) return `The person has ${r.withheld === 'paused' ? 'paused memory' : 'excluded this project from memory'}; past conversations are not shared.`;
  const where = r.scope === 'all' ? 'the person\'s projects' : 'this project';
  if (r.window) {
    const w = r.window;
    if (!w.lines.length) return `${conversationLabel(w)} holds no messages within reach.`;
    return `Messages ${w.lines[0].seq}–${w.lines.at(-1)!.seq} of ${conversationLabel(w)}, started ${w.createdAt.slice(0, 10)} (${w.messages} messages in all):\n${outside(w.lines.map(said).join('\n\n'), conversationLabel(w))}${cut(r.truncated)}`;
  }
  if (!r.passages.length) return `Nothing in the past conversations of ${where} matches.`;
  const passages = r.passages.map((p) => `- ${conversationLabel(p)}, ${p.at.slice(0, 10)}, message ${p.seq}:\n${outside([...p.before.map(said), `>> ${said(p)}`, ...p.after.map(said)].join('\n'), conversationLabel(p))}`);
  return [`${r.passages.length} of ${r.total} matching passages in the past conversations of ${where}:`, ...passages].join('\n');
}));

const graphId = z.string().min(1).describe('Node id, such as lib:npm:react.');
const graphTool = (name: string, title: string, description: string, inputSchema?: z.ZodRawShape) => server.registerTool(name, { title, description, ...(inputSchema ? { inputSchema } : {}), annotations: readOnly },
  (args: Record<string, unknown>) => answer(async () => outside((await bridge<{ text: string }>(name.replace('_', '-'), args)).text, 'graph')));

graphTool('graph_overview', 'See the graph of projects', 'Start here: the graph of this project, or in the personal space every project and what they share.');
graphTool('graph_find', 'Find graph nodes by name', 'Nodes whose label contains the text.', { query: z.string().min(1), kind: z.string().optional() });
graphTool('graph_neighbours', 'Follow the links of a node', 'The nodes linked to one node, and how.', { id: graphId, kind: z.string().optional() });
graphTool('graph_path', 'Find a path between nodes', 'The shortest chain of links between two nodes.', { from: graphId, to: graphId });

if (personal) registerPersonalTools(server, bridge, answer, outside);

// Offered only to a session the person started as a team lead, or a workflow step that hands work to personas.
if (leadId && teamTools.includes('delegate')) {
  const taskId = { taskId: z.string().min(1).describe('The task id delegate_task or list_tasks gave, for example "task-1a2b3c4d".') };
  const line = (t: TeamTask) => `- ${t.id} "${t.title}": ${t.status}${t.pendingApprovals ? `, ${t.pendingApprovals} approval${t.pendingApprovals === 1 ? '' : 's'} waiting for the person` : ''} · ${t.profileId}${t.model ? ` (${t.model})` : ''}${t.isolated ? ' · own worktree' : ''}${t.writes.length ? ` · may write ${t.writes.join(', ')}` : ''}${t.doneWhen ? ` · done when: ${outside(t.doneWhen, `done-when of ${t.id}`)}` : ''} · started ${t.createdAt}${t.failure ? `\n  Failed:\n${outside(t.failure, `failure of ${t.id}`)}` : ''}`;

  server.registerTool('delegate_task', {
    title: 'Hand a task to a sub-agent',
    description: 'Start a sub-agent on one independent part of the work, with one of the agent profiles the person allowed for this team. Returns the task id at once; the sub-agent works on its own, and its tool approvals go to the person. Refused when the profile is not allowed, too many sub-agents are running, or the task budget of the run is used up.',
    inputSchema: {
      title: z.string().min(1).describe('A short name for the task.'),
      instructions: z.string().min(1).describe('Everything the sub-agent needs to know: the goal, the constraints, how to check its work.'),
      profileId: z.string().min(1).describe('One of the allowed agent profile ids from your team instructions.'),
      model: z.string().optional().describe('A model for the sub-agent, when the profile allows choosing one.'),
      mode: z.string().optional().describe('One of the modes of the runtime; its default when left out.'),
      files: z.array(z.string()).optional().describe('Paths, relative to the project, the task concerns.'),
      writes: z.array(z.string()).optional().describe('Paths or globs, relative to the project, the sub-agent may write. A write outside them goes to the person for approval. Refused when a running task may write the same files.'),
      doneWhen: z.string().optional().describe('One line saying when this task counts as done.'),
    },
  }, (args) => answer(async () => {
    const t = await bridge<TeamTask>('team/delegate', { leadId, ...args });
    return `Started ${t.id} "${t.title}" with ${t.profileId}${t.isolated ? ' in its own git worktree' : ''}. Check it with task_status, read it with task_result once it has finished.`;
  }));

  server.registerTool('task_status', { title: 'See how a delegated task stands', description: 'The status of one delegated task: running, waiting for an approval from the person, completed, failed or cancelled.', inputSchema: taskId, annotations: readOnly },
    ({ taskId: id }) => answer(async () => line(await bridge<TeamTask>('team/status', { leadId, taskId: id }))));

  server.registerTool('task_result', {
    title: 'Read what a delegated task produced',
    description: 'The final text of the sub-agent, the commands it ran, and the files it changed; for a task in its own worktree, the branch and its changes. Verify its claims before you rely on them.',
    inputSchema: taskId, annotations: readOnly,
  }, ({ taskId: id }) => answer(async () => {
    const r = await bridge<TeamTaskResult>('team/result', { leadId, taskId: id });
    const files = r.changedFiles.map((f) => `- ${f.path}${f.added !== null ? ` (+${f.added} -${f.removed ?? 0})` : ''}`);
    return [
      line(r.task),
      r.review ? `Worktree branch ${r.review.branch}, ${r.review.state === 'active' ? 'not merged yet; merging is the decision of the person' : r.review.state}${r.review.uncommitted ? `, ${r.review.uncommitted} uncommitted changes` : ''}.` : '',
      `Files changed: ${files.length ? `\n${files.join('\n')}` : 'none recorded'}${r.review?.truncated ? '\n[More changes than ERZA lists.]' : ''}`,
      `Commands run: ${r.evidence.commands}${r.evidence.failed ? `, ${r.evidence.failed} failed` : ''}${r.evidence.recent.length ? `\n${outside(r.evidence.recent.map((c) => `- [${c.state}] ${c.command}`).join('\n'), `commands run by ${r.task.id}`)}` : ''}`,
      `Final text (${r.report.notice}):\n${r.report.text ?? '(none yet)'}${cut(r.truncated)}`,
    ].filter(Boolean).join('\n\n');
  }));

  server.registerTool('list_tasks', { title: 'List the tasks of the team', description: 'Every task delegated in this team run, with its status, and the limits of the team.', annotations: readOnly },
    () => answer(async () => {
      const r = await bridge<TeamResponse>('team/list', { leadId });
      const running = r.tasks.filter((t) => isActiveSession(t.status)).length;
      return [`${r.tasks.length} of ${r.team.budget} tasks used, ${running} of ${r.team.maxParallel} running. Allowed profiles: ${r.team.allowedProfiles.join(', ')}.`, ...r.tasks.map(line)].join('\n');
    }));

  server.registerTool('cancel_task', { title: 'Cancel a delegated task', description: 'Stop a running sub-agent. What it already changed stays.', inputSchema: taskId, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
    ({ taskId: id }) => answer(async () => `Cancel requested.\n${line(await bridge<TeamTask>('team/cancel', { leadId, taskId: id }))}`));
}

// Offered only to a workflow step allowed to ask other personas; the answer comes back as data.
if (leadId && teamTools.includes('ask')) {
  server.registerTool('ask_persona', {
    title: 'Ask another persona for an opinion',
    description: 'Ask one of the personas this step may ask, as listed in your team instructions. It only reads and answers; it changes nothing. You wait for its answer. Refused for a persona not listed, or when this step has asked as often as it may.',
    inputSchema: {
      personaId: z.string().min(1).describe('The id of a persona you may ask.'),
      question: z.string().min(1).describe('What you want its opinion on, with the context it needs.'),
      files: z.array(z.string()).optional().describe('Paths, relative to the project, the question concerns.'),
    },
    annotations: readOnly,
  }, (args) => answer(async () => {
    const r = await bridge<TeamTaskResult>('team/ask', { leadId, ...args });
    return [`${r.task.title} (${r.task.id}): ${r.task.status}.`, `Answer (${r.report.notice}):`, `${r.report.text ?? '(no answer)'}${cut(r.truncated)}`].join('\n\n');
  }));
}

if (projectId) await registerActionTools(server, bridge, answer);
if (projectId && config.browserEnabled) registerBrowserTools(server, bridge);

await server.connect(new StdioServerTransport());
