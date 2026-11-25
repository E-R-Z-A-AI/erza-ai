// Typed where every table meets (route-access.ts): importing access here would close a cycle, since access imports the bus's event type.
export const eventsAccess = {
  'GET /api/events': { action: 'events.read' },
} as const;
