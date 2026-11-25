import { connectionPlaceholder } from '../../workflows/index.ts';
import { NotMapped, param, type NodeMapping, type TranslateContext, type Translation } from './types.ts';

interface Operation { action: string; input: Readonly<Record<string, string>> }
interface Service { service: string; resource: string; operation: string; ops: Readonly<Record<string, Operation>> }

// External service step -> ERZA service action, keyed by resource:operation, with where each ERZA input sits in the step's parameters.
const SERVICES: Readonly<Record<string, Service>> = {
  slack: { service: 'slack', resource: 'message', operation: 'post', ops: { 'message:post': { action: 'post-message', input: { channel: 'channelId|channel', text: 'text' } } } },
  gmail: { service: 'gmail', resource: 'message', operation: 'send', ops: { 'message:send': { action: 'send-email', input: { to: 'sendTo|toList', subject: 'subject', body: 'message|text' } }, 'message:getAll': { action: 'search-messages', input: { query: 'filters.q' } } } },
  telegram: { service: 'telegram', resource: 'message', operation: 'sendMessage', ops: { 'message:sendMessage': { action: 'send-message', input: { chat_id: 'chatId', text: 'text' } } } },
  googleSheets: { service: 'google-sheets', resource: 'sheet', operation: 'read', ops: { 'sheet:append': { action: 'append-row', input: { spreadsheet_id: 'documentId', range: 'sheetName' } }, 'sheet:read': { action: 'read-range', input: { spreadsheet_id: 'documentId', range: 'sheetName' } } } },
  github: { service: 'github', resource: 'issue', operation: 'create', ops: { 'issue:create': { action: 'create-issue', input: { owner: 'owner', repo: 'repository', title: 'title', body: 'body' } }, 'issue:createComment': { action: 'comment', input: { owner: 'owner', repo: 'repository', issue_number: 'issueNumber', body: 'body' } } } },
  airtable: { service: 'airtable', resource: 'record', operation: 'create', ops: { 'record:create': { action: 'create-record', input: { base: 'base', table: 'table' } }, 'record:search': { action: 'list-records', input: { base: 'base', table: 'table' } } } },
  hubspot: { service: 'hubspot', resource: 'contact', operation: 'upsert', ops: { 'contact:upsert': { action: 'create-contact', input: { email: 'email' } } } },
  notion: { service: 'notion', resource: 'databasePage', operation: 'create', ops: { 'databasePage:create': { action: 'create-page', input: { database_id: 'databaseId' } } } },
  postgres: { service: 'postgres', resource: 'database', operation: 'executeQuery', ops: { 'database:executeQuery': { action: 'query', input: { sql: 'query' } } } },
  discord: { service: 'discord-webhook', resource: 'message', operation: 'send', ops: { 'message:send': { action: 'send-message', input: { content: 'content' } } } },
};

function translate(n: { parameters: Record<string, unknown> }, cx: TranslateContext, s: Service): Translation {
  const resource = String(param(n.parameters, 'resource') ?? s.resource);
  const operation = String(param(n.parameters, 'operation') ?? s.operation);
  const op = s.ops[`${resource}:${operation}`];
  if (!op) throw new NotMapped(`its ${resource} ${operation} operation has no ERZA action yet`);
  const actions = cx.actions(s.service);
  if (!actions?.includes(op.action)) throw new NotMapped(`ERZA's ${s.service} connector has no ${op.action} action`);
  const input: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const [key, at] of Object.entries(op.input)) {
    const raw = param(n.parameters, at);
    if (raw === undefined) { missing.push(key); continue; }
    const v = cx.value(raw);
    input[key] = v.kind === 'literal' && (typeof v.value === 'string' || typeof v.value === 'number' || typeof v.value === 'boolean') ? v.value : cx.expression(raw, key);
  }
  const notes = [`it uses your ${s.service} connection, which you connect in Apps; an import never brings the account`];
  if (missing.length) notes.push(`fill in ${missing.join(', ')} in the step`);
  return {
    node: { type: 'service.action', config: { connection: connectionPlaceholder(s.service), service: s.service, action: op.action, ...(Object.keys(input).length ? { input } : {}), output: cx.key } },
    changed: true, notes, checklist: [`Connect your ${s.service} account in Apps and choose it in "${cx.name}".`],
  };
}

export const SERVICE_MAPPINGS: readonly NodeMapping[] = Object.entries(SERVICES).map(([type, s]) => ({
  sourceType: `base.${type}`, erza: 'service.action', requires: ['service.action'], produces: 'one', data: { root: 'state' }, limits: ['only operations ERZA\'s connector has'],
  translate: (n, cx) => translate(n, cx, s),
}));
