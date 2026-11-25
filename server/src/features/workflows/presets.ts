import type { WorkflowPreset } from '../../../../contracts/workflows.ts';
import { connectionPlaceholder } from './connection-need.ts';

const expr = (src: string) => ({ lang: 'cel' as const, src });

// Each preset is data: a step type, the config it starts from, and the few blanks a person fills. Adding a service is adding an entry here.
export const PRESETS: readonly WorkflowPreset[] = [
  {
    id: 'github.create-issue', service: 'GitHub', title: 'Create an issue', summary: 'Opens an issue in a repository through your GitHub connection.',
    type: 'tool.mcp', connectionHint: 'github',
    config: { tool: 'create_issue', arguments: { owner: '', repo: '', title: expr('state.title'), body: expr('state.body') }, output: 'issue' },
    fields: [{ path: 'arguments.owner', label: 'Owner' }, { path: 'arguments.repo', label: 'Repository' }],
  },
  {
    id: 'github.comment', service: 'GitHub', title: 'Comment on an issue or pull request', summary: 'Adds a comment through your GitHub connection.',
    type: 'tool.mcp', connectionHint: 'github',
    config: { tool: 'add_issue_comment', arguments: { owner: '', repo: '', issue_number: 1, body: expr('state.comment') }, output: 'comment' },
    fields: [{ path: 'arguments.owner', label: 'Owner' }, { path: 'arguments.repo', label: 'Repository' }, { path: 'arguments.issue_number', label: 'Number' }],
  },
  {
    id: 'slack.post-message', service: 'Slack', title: 'Post a message', summary: 'Posts to a channel through your Slack connection.',
    type: 'tool.mcp', connectionHint: 'slack',
    config: { tool: 'slack_post_message', arguments: { channel_id: '', text: expr('state.message') }, output: 'posted' },
    fields: [{ path: 'arguments.channel_id', label: 'Channel id' }],
  },
  {
    id: 'slack.incoming-webhook', service: 'Slack', title: 'Post with an incoming webhook', summary: 'Posts to a channel with no connection; the webhook address is a secret named SLACK_WEBHOOK_URL, and the message body is state.payload.',
    type: 'http.request',
    config: { method: 'POST', url: '{{secret.SLACK_WEBHOOK_URL}}', body: expr('state.payload'), output: 'posted' },
    fields: [],
  },
  {
    id: 'gmail.send-email', service: 'Gmail', title: 'Send an email', summary: 'Sends a message through your Gmail connection.',
    type: 'tool.mcp', connectionHint: 'gmail',
    config: { tool: 'send_email', arguments: { to: '', subject: expr('state.subject'), body: expr('state.body') }, output: 'sent' },
    fields: [{ path: 'arguments.to', label: 'To' }],
  },
  {
    id: 'notion.create-page', service: 'Notion', title: 'Create a page', summary: 'Creates a page in a database with the Notion API; the key is a secret named NOTION_TOKEN, and the page body is state.payload.',
    type: 'http.request',
    config: {
      method: 'POST', url: 'https://api.notion.com/v1/pages', output: 'page',
      headers: { Authorization: 'Bearer {{secret.NOTION_TOKEN}}', 'Notion-Version': '2022-06-28' },
      body: expr('state.payload'),
    },
    fields: [],
  },
];

const BY_ID = new Map(PRESETS.map((p) => [p.id, p]));
export const preset = (id: string) => BY_ID.get(id);

// The step a preset becomes: its config with the filled blanks put in, as a plain step of the base type.
export function expandPreset(p: WorkflowPreset, connection: string | null, values: Record<string, string | number> = {}): { type: string; config: Record<string, unknown> } {
  const config = structuredClone(p.config) as Record<string, unknown>;
  for (const f of p.fields) {
    const value = values[f.path];
    if (value === undefined) continue;
    const keys = f.path.split('.');
    const last = keys.pop()!;
    let at = config;
    for (const k of keys) at = at[k] as Record<string, unknown>;
    at[last] = value;
  }
  return { type: p.type, config: p.type === 'tool.mcp' ? { connection: connection ?? connectionPlaceholder(p.service), ...config } : config };
}
