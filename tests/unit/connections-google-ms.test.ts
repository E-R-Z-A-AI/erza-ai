import { describe, expect, it } from 'vitest';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import { problemsOf } from '../../server/src/features/connections/definition.ts';
import { buildRequest, dig, inputProblems } from '../../server/src/features/connections/mapping.ts';
import { scopesFor } from '../../server/src/features/connections/oauth.ts';

const catalog = new ServiceCatalog(null);
const IDS = ['gmail', 'google-drive', 'google-calendar', 'google-sheets', 'outlook-mail', 'outlook-calendar', 'microsoft-teams', 'onedrive'];

interface Shot { path: string; query: Record<string, string>; method: string; headers: Record<string, string>; body: unknown; raw: string | undefined }
function shot(service: string, action: string, input: Record<string, unknown>, settings: Record<string, string> = {}): Shot {
  const def = catalog.get(service)!;
  const a = def.actions.find((x) => x.id === action)!;
  expect(inputProblems(a.input, input), `${service}.${action} input`).toEqual([]);
  const r = buildRequest(def.baseUrl, a, input, settings);
  const u = new URL(r.url);
  let body: unknown = r.body;
  try { body = r.body === undefined ? undefined : JSON.parse(r.body); } catch { /* raw text */ }
  return { path: u.pathname, query: Object.fromEntries(u.searchParams), method: r.method, headers: r.headers, body, raw: r.body };
}

describe('Google and Microsoft service files', () => {
  it('ship, validate and are consistent', () => {
    for (const id of IDS) {
      const def = catalog.get(id);
      expect(def, id).toBeDefined();
      expect(problemsOf(def!), id).toEqual([]);
      expect(def!.auth.kind).toBe('oauth2');
    }
  });

  it('use the Google and Microsoft authorize and token endpoints with PKCE, and no client of ERZA\'s own', () => {
    for (const id of IDS) {
      const a = catalog.get(id)!.auth as { authorizeUrl: string; tokenUrl: string; pkce: boolean };
      expect(a.pkce).toBe(true);
      expect(id.startsWith('google') || id === 'gmail' ? a.authorizeUrl.startsWith('https://accounts.google.com/') && a.tokenUrl.startsWith('https://oauth2.googleapis.com/') : a.authorizeUrl.startsWith('https://login.microsoftonline.com/common/oauth2/v2.0/') && a.tokenUrl.startsWith('https://login.microsoftonline.com/common/oauth2/v2.0/')).toBe(true);
    }
  });

  it('show the redirect address placeholder in every setup guide', () => {
    for (const id of IDS) expect(catalog.get(id)!.setup!.steps.join(' ')).toContain('{redirectUri}');
  });

  it('keep sending, deleting and sharing behind approval and reads free of it', () => {
    const risky = Object.fromEntries(IDS.flatMap((id) => catalog.get(id)!.actions.filter((a) => a.risky).map((a) => [`${id}.${a.id}`, a.risky])));
    expect(risky).toEqual({
      'gmail.send-email': 'send', 'gmail.reply-to-email': 'send', 'google-drive.share-file': 'share', 'google-calendar.update-event': 'send', 'google-calendar.delete-event': 'delete',
      'outlook-mail.send-email': 'send', 'microsoft-teams.send-channel-message': 'send', 'onedrive.share-file': 'share',
      'onedrive.upload-text-file': 'delete', 'onedrive.upload-text-file-to-folder': 'delete',
    });
    for (const id of IDS) for (const a of catalog.get(id)!.actions.filter((x) => x.method === 'GET')) expect(a.risky, `${id}.${a.id}`).toBeUndefined();
  });

  it('ask a read-only action for read-only permissions', () => {
    const readScope = /readonly|\.Read$|\.ReadBasic\.All$|offline_access|User\.Read/;
    for (const id of IDS) for (const a of catalog.get(id)!.actions.filter((x) => x.method === 'GET')) for (const s of a.scopes ?? []) expect(s, `${id}.${a.id}`).toMatch(readScope);
    expect(scopesFor(catalog.get('google-drive')!, ['search-files'])).toEqual(['https://www.googleapis.com/auth/drive.metadata.readonly']);
    expect(scopesFor(catalog.get('google-drive')!, ['create-folder'])).toEqual(['https://www.googleapis.com/auth/drive.file']);
    expect(scopesFor(catalog.get('outlook-mail')!, ['list-messages'])).toEqual(['Mail.Read', 'offline_access', 'User.Read']);
  });
});

describe('Gmail', () => {
  it('replies inside the thread with the reply headers', () => {
    const r = shot('gmail', 'reply-to-email', { threadId: 'T1', inReplyTo: '<abc@mail.test>', to: 'a@b.test', subject: 'Re: Hi', body: 'Yes' });
    expect([r.method, r.path]).toEqual(['POST', '/gmail/v1/users/me/messages/send']);
    const b = r.body as { threadId: string; raw: string };
    expect(b.threadId).toBe('T1');
    const mail = Buffer.from(b.raw, 'base64url').toString();
    expect(mail).toContain('In-Reply-To: <abc@mail.test>');
    expect(mail).toContain('References: <abc@mail.test>');
    expect(r.headers['content-type']).toBe('application/json');
  });

  it('adds labels and lists them', () => {
    const add = shot('gmail', 'add-label', { id: 'M1', add: ['Label_1'] });
    expect([add.method, add.path, add.body]).toEqual(['POST', '/gmail/v1/users/me/messages/M1/modify', { addLabelIds: ['Label_1'] }]);
    const list = shot('gmail', 'list-labels', {});
    expect([list.method, list.path]).toEqual(['GET', '/gmail/v1/users/me/labels']);
  });
});

describe('Google Drive', () => {
  it('searches by name and lists, with the same host for every call', () => {
    const s = shot('google-drive', 'search-files', { text: 'budget', limit: 5 });
    expect(s.path).toBe('/drive/v3/files');
    expect(s.query).toMatchObject({ q: "name contains 'budget' and trashed = false", pageSize: '5', orderBy: 'modifiedTime desc' });
    expect(shot('google-drive', 'list-files', {}).query.q).toBeUndefined();
  });

  it('uploads a text file as multipart/related with the name in the metadata part', () => {
    const r = shot('google-drive', 'upload-text-file', { name: 'a "b".txt', content: 'hello', folder_id: 'F9' });
    expect([r.method, r.path]).toEqual(['POST', '/upload/drive/v3/files']);
    expect(r.query.uploadType).toBe('multipart');
    const boundary = /^multipart\/related; boundary=(.+)$/.exec(r.headers['content-type'])![1];
    const parts = r.raw!.split(`--${boundary}`).filter((p) => p.trim() && p.trim() !== '--');
    expect(parts).toHaveLength(2);
    expect(JSON.parse(parts[0].split('\r\n\r\n')[1].trim())).toEqual({ name: 'a "b".txt', mimeType: 'text/plain', parents: ['F9'] });
    expect(parts[1]).toContain('Content-Type: text/plain; charset=UTF-8');
    expect(parts[1].split('\r\n\r\n')[1].trim()).toBe('hello');
    expect((shot('google-drive', 'upload-text-file', { name: 'n', content: 'c' }).raw!.match(/"parents":\[\]/) ?? []).length).toBe(1);
  });

  it('creates a folder and shares a file', () => {
    expect(shot('google-drive', 'create-folder', { name: 'Reports' }).body).toEqual({ name: 'Reports', mimeType: 'application/vnd.google-apps.folder', parents: [] });
    const share = shot('google-drive', 'share-file', { id: 'F1', role: 'reader', type: 'user', email: 'x@y.test', notify: false });
    expect([share.method, share.path, share.body, share.query.sendNotificationEmail]).toEqual(['POST', '/drive/v3/files/F1/permissions', { role: 'reader', type: 'user', emailAddress: 'x@y.test' }, 'false']);
  });
});

describe('Google Calendar', () => {
  it('lists, creates, changes and deletes events', () => {
    const list = shot('google-calendar', 'list-events', { calendar_id: 'primary', from: '2026-11-18T00:00:00Z', to: '2026-11-19T00:00:00Z' });
    expect(list.path).toBe('/calendar/v3/calendars/primary/events');
    expect(list.query).toMatchObject({ timeMin: '2026-11-18T00:00:00Z', timeMax: '2026-11-19T00:00:00Z', singleEvents: 'true', orderBy: 'startTime' });
    const made = shot('google-calendar', 'create-event', { calendar_id: 'a@b.test', title: 'Sync', start: '2026-11-18T09:00:00', end: '2026-11-18T09:30:00', time_zone: 'Europe/Berlin' });
    expect([made.method, made.path]).toEqual(['POST', '/calendar/v3/calendars/a%40b.test/events']);
    expect(made.body).toEqual({ summary: 'Sync', start: { dateTime: '2026-11-18T09:00:00', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-11-18T09:30:00', timeZone: 'Europe/Berlin' } });
    const upd = shot('google-calendar', 'update-event', { calendar_id: 'primary', event_id: 'E1', title: 'New' });
    expect([upd.method, upd.path, upd.body, upd.query.sendUpdates]).toEqual(['PATCH', '/calendar/v3/calendars/primary/events/E1', { summary: 'New' }, 'all']);
    const del = shot('google-calendar', 'delete-event', { calendar_id: 'primary', event_id: 'E1' });
    expect([del.method, del.path, del.body]).toEqual(['DELETE', '/calendar/v3/calendars/primary/events/E1', undefined]);
  });
});

describe('Google Sheets', () => {
  it('reads, appends a row and updates a range', () => {
    expect(shot('google-sheets', 'read-range', { spreadsheet_id: 'S1', range: 'Sheet1!A1:B2' }).path).toBe('/v4/spreadsheets/S1/values/Sheet1!A1%3AB2');
    const add = shot('google-sheets', 'append-row', { spreadsheet_id: 'S1', range: 'Sheet1', row: ['a', 2] });
    expect([add.method, add.path, add.body]).toEqual(['POST', '/v4/spreadsheets/S1/values/Sheet1:append', { values: [['a', 2]] }]);
    expect(add.query).toEqual({ valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS' });
    const put = shot('google-sheets', 'update-range', { spreadsheet_id: 'S1', range: 'Sheet1!A1', values: [['x']] });
    expect([put.method, put.body]).toEqual(['PUT', { range: 'Sheet1!A1', majorDimension: 'ROWS', values: [['x']] }]);
  });

  it('watches the sheet named in the connection settings and keeps those settings optional', () => {
    const t = catalog.get('google-sheets')!.triggers[0] as { request: { path: string } };
    const r = buildRequest(catalog.get('google-sheets')!.baseUrl, { method: 'GET', path: t.request.path }, {}, { watch_spreadsheet: 'S123456789', watch_range: 'Tab!A:C' });
    expect(new URL(r.url).pathname).toBe('/v4/spreadsheets/S123456789/values/Tab!A%3AC');
    expect(Object.values(catalog.get('google-sheets')!.settings!).every((s) => s.optional)).toBe(true);
  });
});

describe('Outlook, Teams and OneDrive', () => {
  it('sends mail through Graph with one recipient', () => {
    const r = shot('outlook-mail', 'send-email', { to: 'a@b.test', subject: 'S', body: 'B' });
    expect([r.method, r.path]).toEqual(['POST', '/v1.0/me/sendMail']);
    expect(r.body).toEqual({ message: { subject: 'S', body: { contentType: 'Text', content: 'B' }, toRecipients: [{ emailAddress: { address: 'a@b.test' } }] }, saveToSentItems: true });
  });

  it('lists and searches messages', () => {
    const l = shot('outlook-mail', 'list-messages', { limit: 5, filter: 'isRead eq false' });
    expect(l.path).toBe('/v1.0/me/mailFolders/inbox/messages');
    expect(l.query).toMatchObject({ $top: '5', $filter: 'isRead eq false' });
    expect(l.query.$orderby).toBeUndefined();
    expect(shot('outlook-mail', 'search-messages', { query: 'invoice' }).query.$search).toBe('"invoice"');
  });

  it('lists and creates calendar events', () => {
    const cv = shot('outlook-calendar', 'list-events', { from: '2026-11-18T00:00:00Z', to: '2026-11-19T00:00:00Z' });
    expect(cv.path).toBe('/v1.0/me/calendar/calendarView');
    expect(cv.query).toMatchObject({ startDateTime: '2026-11-18T00:00:00Z', endDateTime: '2026-11-19T00:00:00Z' });
    const c = shot('outlook-calendar', 'create-event', { title: 'T', start: '2026-11-18T09:00:00', end: '2026-11-18T10:00:00', time_zone: 'UTC' });
    expect([c.method, c.path]).toEqual(['POST', '/v1.0/me/events']);
    expect(c.body).toMatchObject({ subject: 'T', start: { dateTime: '2026-11-18T09:00:00', timeZone: 'UTC' } });
  });

  it('lists teams and channels and posts a channel message', () => {
    expect(shot('microsoft-teams', 'list-teams', {}).path).toBe('/v1.0/me/joinedTeams');
    expect(shot('microsoft-teams', 'list-channels', { team_id: 'T1' }).path).toBe('/v1.0/teams/T1/channels');
    const m = shot('microsoft-teams', 'send-channel-message', { team_id: 'T1', channel_id: '19:c@thread.tacv2', text: 'hi' });
    expect([m.method, m.path, m.body]).toEqual(['POST', '/v1.0/teams/T1/channels/19%3Ac%40thread.tacv2/messages', { body: { contentType: 'text', content: 'hi' } }]);
  });

  it('lists, searches, uploads raw text (asking first, since it replaces a file of the same name), and shares in OneDrive', () => {
    expect(shot('onedrive', 'list-files', {}).path).toBe('/v1.0/me/drive/root/children');
    expect(shot('onedrive', 'list-folder', { folder_id: 'F1' }).path).toBe('/v1.0/me/drive/items/F1/children');
    expect(shot('onedrive', 'search-files', { query: 'plan' }).path).toBe("/v1.0/me/drive/root/search(q='plan')");
    const up = shot('onedrive', 'upload-text-file', { name: 'n.txt', content: 'plain "text"' });
    expect([up.method, up.path, up.raw, up.headers['content-type']]).toEqual(['PUT', '/v1.0/me/drive/root:/n.txt:/content', 'plain "text"', 'text/plain']);
    const into = shot('onedrive', 'upload-text-file-to-folder', { folder_id: 'F1', name: 'n.txt', content: 'x' });
    expect([into.method, into.path]).toEqual(['PUT', '/v1.0/me/drive/items/F1:/n.txt:/content']);
    const share = shot('onedrive', 'share-file', { id: 'I1', type: 'view', scope: 'organization' });
    expect([share.method, share.path, share.body]).toEqual(['POST', '/v1.0/me/drive/items/I1/createLink', { type: 'view', scope: 'organization' }]);
  });
});

describe('format additions', () => {
  it('reads a key that contains a dot when the dot is escaped', () => {
    expect(dig({ '@odata.deltaLink': 'x', a: { b: 1 } }, '@odata\\.deltaLink')).toBe('x');
    expect(dig({ a: { b: 1 } }, 'a.b')).toBe(1);
  });

  it('reads a delta token out of a Graph link in both of its forms', () => {
    const match = (catalog.get('onedrive')!.triggers[0] as { cursor: { match: string } }).cursor.match;
    for (const link of ["https://graph.microsoft.com/v1.0/me/drive/root/delta?token=abc123", "https://graph.microsoft.com/v1.0/me/drive/root/delta?(token='abc123')", "https://graph.microsoft.com/v1.0/me/drive/delta(token=abc123)"]) {
      expect(new RegExp(match).exec(link)?.[1], link).toBe('abc123');
    }
  });
});
