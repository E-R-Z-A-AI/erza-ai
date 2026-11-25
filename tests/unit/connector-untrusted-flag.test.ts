import { describe, expect, it } from 'vitest';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import { serviceActions } from '../../server/src/features/workflows/actions/sources/service.ts';

const catalog = new ServiceCatalog(null);
const READS_OTHERS: Record<string, string[]> = {
  'google-docs': ['get-document'], wordpress: ['list-posts', 'get-post'], supabase: ['select-rows'], pipedrive: ['list-deals'],
  redis: ['get-value', 'list-range'], 'facebook-graph': ['list-page-posts', 'list-instagram-media'], 'email-imap-smtp': ['list-messages', 'get-message'],
  'brave-search': ['search'], tavily: ['search'], serpapi: ['search'],
};

describe('untrusted output in the action catalogue', () => {
  it('every action that returns other people\'s text carries the mark, and the catalogue shows it', () => {
    const connections = Object.keys(READS_OTHERS).map((service) => ({ id: `c-${service}`, name: service, service }));
    const rows = serviceActions({ connections: () => connections, definition: (id) => catalog.get(id), problem: () => null });
    for (const [service, ids] of Object.entries(READS_OTHERS)) {
      for (const a of catalog.get(service)!.actions) {
        const row = rows.find((r) => r.id === `service:c-${service}/${a.id}`)!;
        expect(row.untrusted, `${service}/${a.id}`).toBe(ids.includes(a.id) ? true : undefined);
      }
    }
  });
});
