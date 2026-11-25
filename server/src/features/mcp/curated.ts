import type { McpCatalogEntry, McpCuration } from '../../../../contracts/api.ts';

// Well-known MCP servers, each checked against the service's own documentation page (curation.source). Catalog data,
// not configuration: listing one connects, installs and trusts nothing. tested stays empty until ERZA ran it.
type Curated = Omit<McpCatalogEntry, 'id' | 'source' | 'version' | 'packages' | 'curation'> & { curation: Omit<McpCuration, 'official'> };

const CURATED: Curated[] = [
  {
    name: 'github', title: 'GitHub', description: "GitHub's official MCP server: repositories, issues, pull requests, Actions and notifications.",
    transports: ['http'], remoteUrl: 'https://api.githubcopilot.com/mcp/', requires: ['Authorization'], homepage: 'https://github.com/github/github-mcp-server',
    curation: { service: 'GitHub', publisher: 'GitHub', capabilities: ['read', 'write', 'send'], requirements: ['OAuth sign-in, or a personal access token as Authorization: Bearer', 'Copilot Business or Enterprise organisations must allow MCP servers'], tested: [], status: 'available', source: 'https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/set-up-the-github-mcp-server' },
  },
  {
    name: 'notion', title: 'Notion', description: "Notion's hosted MCP server: search, read and edit pages and databases.",
    transports: ['http'], remoteUrl: 'https://mcp.notion.com/mcp', requires: [], homepage: 'https://developers.notion.com/guides/mcp/get-started-with-mcp',
    curation: { service: 'Notion', publisher: 'Notion', capabilities: ['read', 'write'], requirements: ['OAuth sign-in to a Notion workspace', 'Guests cannot connect'], tested: [], status: 'available', source: 'https://developers.notion.com/guides/mcp/get-started-with-mcp' },
  },
  {
    name: 'stripe', title: 'Stripe', description: "Stripe's MCP server: read and change Stripe objects, including refunds and Treasury money movement.",
    transports: ['http'], remoteUrl: 'https://mcp.stripe.com', requires: ['Authorization'], homepage: 'https://docs.stripe.com/mcp',
    curation: { service: 'Stripe', publisher: 'Stripe', capabilities: ['read', 'write', 'spend'], requirements: ['OAuth sign-in, or an agent API key as Authorization: Bearer', 'An account admin can turn MCP access off'], tested: [], status: 'available', source: 'https://docs.stripe.com/mcp' },
  },
  {
    name: 'figma', title: 'Figma', description: "Figma's remote MCP server: design context from files, and writing to the canvas (beta).",
    transports: ['http'], remoteUrl: 'https://mcp.figma.com/mcp', requires: [], homepage: 'https://developers.figma.com/docs/figma-mcp-server/',
    curation: { service: 'Figma', publisher: 'Figma', capabilities: ['read', 'write'], requirements: ['Sign-in to a Figma account', "Only clients in Figma's MCP catalog can connect", 'Writing outside drafts needs a Full seat'], tested: [], status: 'available', source: 'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/' },
  },
  {
    name: 'hubspot', title: 'HubSpot', description: "HubSpot's remote MCP server: CRM records, marketing and conversation data.",
    transports: ['http'], remoteUrl: 'https://mcp.hubspot.com', requires: [], homepage: 'https://developers.hubspot.com/mcp',
    curation: { service: 'HubSpot', publisher: 'HubSpot', capabilities: ['read', 'write'], requirements: ['OAuth with an MCP connector app on the HubSpot developer platform', 'A HubSpot admin connects first'], tested: [], status: 'available', source: 'https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server' },
  },
  {
    name: 'intercom', title: 'Intercom', description: "Intercom's MCP server: conversations, contacts and help-center articles (US workspaces; EU at mcp.eu.intercom.com).",
    transports: ['http'], remoteUrl: 'https://mcp.intercom.com/mcp', requires: [], homepage: 'https://developers.intercom.com/docs/guides/mcp',
    curation: { service: 'Intercom', publisher: 'Intercom', capabilities: ['read', 'write'], requirements: ['OAuth sign-in or a bearer token', 'Australian workspaces are not supported'], tested: [], status: 'available', source: 'https://developers.intercom.com/docs/guides/mcp' },
  },
  {
    name: 'linear', title: 'Linear', description: "Linear's MCP server: issues, projects and comments. A read-only address is /mcp/readonly.",
    transports: ['http'], remoteUrl: 'https://mcp.linear.app/mcp', requires: [], homepage: 'https://linear.app/docs/mcp',
    curation: { service: 'Linear', publisher: 'Linear', capabilities: ['read', 'write'], requirements: ['OAuth sign-in, or an API key as Authorization: Bearer'], tested: [], status: 'available', source: 'https://linear.app/docs/mcp' },
  },
  {
    name: 'slack', title: 'Slack', description: "Slack's MCP server: search and read channels and messages, and post as you.",
    transports: ['http'], remoteUrl: 'https://mcp.slack.com/mcp', requires: [], homepage: 'https://docs.slack.dev/ai/slack-mcp-server/',
    curation: { service: 'Slack', publisher: 'Slack', capabilities: ['read', 'write', 'send'], requirements: ['OAuth sign-in to a Slack workspace', 'A workspace admin may need to approve the connection', 'If Slack does not register ERZA itself, a Slack app with MCP turned on, used as your own OAuth client'], tested: [], status: 'beta', source: 'https://docs.slack.dev/ai/slack-mcp-server/' },
  },
  {
    name: 'sentry', title: 'Sentry', description: "Sentry's MCP server: issues, errors and project data.",
    transports: ['http'], remoteUrl: 'https://mcp.sentry.dev/mcp', requires: [], homepage: 'https://mcp.sentry.dev',
    curation: { service: 'Sentry', publisher: 'Sentry', capabilities: ['read'], requirements: ['OAuth sign-in to Sentry'], tested: [], status: 'available', source: 'https://mcp.sentry.dev' },
  },
  {
    name: 'square', title: 'Square', description: "Square's MCP server: customers, orders and catalog items.",
    transports: ['http'], remoteUrl: 'https://mcp.squareup.com/mcp', requires: [], homepage: 'https://developer.squareup.com/docs/mcp',
    curation: { service: 'Square', publisher: 'Square', capabilities: ['read', 'write'], requirements: ['OAuth sign-in with granular scopes'], tested: [], status: 'beta', source: 'https://developer.squareup.com/docs/mcp' },
  },
  {
    name: 'paypal', title: 'PayPal', description: "PayPal's MCP server: invoices and other PayPal data. Sandbox at mcp.sandbox.paypal.com.",
    transports: ['http'], remoteUrl: 'https://mcp.paypal.com/http', requires: [], homepage: 'https://developer.paypal.com/tools/mcp-server/',
    curation: { service: 'PayPal', publisher: 'PayPal', capabilities: ['read', 'write'], requirements: ['A PayPal app client id and secret, then PayPal sign-in'], tested: [], status: 'available', source: 'https://developer.paypal.com/tools/mcp-server/' },
  },
  {
    name: 'google-gmail', title: 'Gmail (Google Workspace)', description: "Google's Gmail MCP server: read mail and create drafts; it lists no tool that sends.",
    transports: ['http'], remoteUrl: 'https://gmailmcp.googleapis.com/mcp/v1', requires: [], homepage: 'https://developers.google.com/workspace/guides/configure-mcp-servers',
    curation: { service: 'Google', publisher: 'Google', capabilities: ['read', 'write'], requirements: ['Google Workspace Developer Preview Program', 'OAuth 2.0 client flagged for AI agents', 'The Gmail MCP API enabled in the Cloud project'], tested: [], status: 'experimental', source: 'https://developers.google.com/workspace/guides/configure-mcp-servers' },
  },
  {
    name: 'google-calendar', title: 'Google Calendar (Google Workspace)', description: "Google's Calendar MCP server: read and change events, and answer invitations.",
    transports: ['http'], remoteUrl: 'https://calendarmcp.googleapis.com/mcp/v1', requires: [], homepage: 'https://developers.google.com/workspace/guides/configure-mcp-servers',
    curation: { service: 'Google', publisher: 'Google', capabilities: ['read', 'write', 'send'], requirements: ['Google Workspace Developer Preview Program', 'OAuth 2.0 client flagged for AI agents', 'The Calendar MCP API enabled in the Cloud project'], tested: [], status: 'experimental', source: 'https://developers.google.com/workspace/guides/configure-mcp-servers' },
  },
  {
    name: 'codegraph', title: 'CodeGraph', description: 'A local code graph (tree-sitter and SQLite) served over MCP: symbols, calls, imports and a blast radius per change. Runs on this computer; add it in your runtime as "codegraph serve --mcp".',
    transports: ['stdio'], remoteUrl: null, requires: [], homepage: 'https://github.com/colbymchenry/codegraph',
    curation: { service: 'CodeGraph', publisher: 'CodeGraph', capabilities: ['read'], requirements: ['npm install -g @colbymchenry/codegraph (MIT; bundles its own Node, about 265 MB on Windows)', 'codegraph init in the project, which writes a .codegraph/ folder inside it', 'Anonymous usage statistics are on unless DO_NOT_TRACK=1 or CODEGRAPH_TELEMETRY=0'], tested: ['Version 1.6.2 indexed and queried through its SDK on Windows; its MCP server was not started here'], status: 'available', source: 'https://github.com/colbymchenry/codegraph#readme' },
  },
];

export const curatedEntries: McpCatalogEntry[] = CURATED.map(({ curation, ...e }) => ({
  ...e, id: `curated:${e.name}`, source: 'curated', version: null, packages: [], curation: { ...curation, official: curation.publisher === curation.service },
}));

const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase();

// A registry or saved definition that points at a curated server's address carries its curation too.
export const curationFor = (remoteUrl: string | null): McpCuration | undefined => (remoteUrl ? curatedEntries.find((c) => c.remoteUrl && sameUrl(c.remoteUrl, remoteUrl))?.curation : undefined);
