import type { Credential } from './types.ts';

// External credential type -> the ERZA service whose connection replaces it. An import never brings the account itself.
const CONNECTIONS: Readonly<Record<string, string>> = {
  gmailOAuth2: 'gmail', gmailOAuth2Api: 'gmail', slackApi: 'slack', slackOAuth2Api: 'slack', telegramApi: 'telegram',
  googleSheetsOAuth2Api: 'google-sheets', googleDriveOAuth2Api: 'google-drive', googleCalendarOAuth2Api: 'google-calendar', googleDocsOAuth2Api: 'google-docs',
  notionApi: 'notion', notionOAuth2Api: 'notion', githubApi: 'github', githubOAuth2Api: 'github',
  airtableTokenApi: 'airtable', airtableApi: 'airtable', airtableOAuth2Api: 'airtable', hubspotApi: 'hubspot', hubspotAppToken: 'hubspot', hubspotOAuth2Api: 'hubspot',
  discordBotApi: 'discord', discordWebhookApi: 'discord-webhook', postgres: 'postgres', mySql: 'mysql',
  microsoftOutlookOAuth2Api: 'outlook-mail', microsoftTeamsOAuth2Api: 'microsoft-teams', stripeApi: 'stripe', shopifyApi: 'shopify', shopifyAccessTokenApi: 'shopify',
  twilioApi: 'twilio', sendGridApi: 'sendgrid', zendeskApi: 'zendesk', wordpressApi: 'wordpress', supabaseApi: 'supabase', pipedriveApi: 'pipedrive',
  typeformApi: 'typeform', whatsAppApi: 'whatsapp', aws: 's3', gitlabApi: 'gitlab', gitlabOAuth2Api: 'gitlab', intercomApi: 'intercom', calendlyApi: 'calendly',
};
const MODEL = /^(openAi|anthropic|googlePalm|googleGemini|mistral|groq|ollama|azureOpenAi|deepSeek|openRouter|xAi|cohere|huggingFace|vertex)/i;
const GENERIC = /^(httpHeaderAuth|httpBasicAuth|httpQueryAuth|httpBearerAuth|httpDigestAuth|httpCustomAuth|oAuth2Api|oAuth1Api)$/;

const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/\W+/g, '_').toUpperCase();

// A vault name for a login the file only names: IMPORT_, the credential type and the step id.
export const importSecretName = (type: string, nodeId: string): string => `IMPORT_${snake(type)}_${snake(nodeId)}`.replace(/_+/g, '_').slice(0, 64);

export function credentialOf(type: string, nodeId: string): Credential {
  if (Object.hasOwn(CONNECTIONS, type)) return { kind: 'connection', service: CONNECTIONS[type]! };
  if (MODEL.test(type)) return { kind: 'profile' };
  if (GENERIC.test(type)) return { kind: 'secret', name: importSecretName(type, nodeId) };
  return { kind: 'unknown', type };
}

// One checklist line per login a step names; the credential's own name in the file is never shown or kept.
export function credentialLine(c: Credential, step: string): string {
  if (c.kind === 'connection') return `Connect your ${c.service} account in Apps for "${step}".`;
  if (c.kind === 'profile') return `Choose a model profile for "${step}".`;
  if (c.kind === 'secret') return `Put the login of "${step}" in the vault as ${c.name}; the file names the login but never holds it.`;
  return `"${step}" used a ${c.type} login, which has no ERZA counterpart yet; connect what it reaches yourself.`;
}
