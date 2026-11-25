import type { ActionDescriptor } from '../port.ts';

export interface ServiceFacts {
  connections: () => { id: string; name: string; service: string }[];
  definition: (serviceId: string) => { name: string; actions: { id: string; title: string; summary: string; risky?: 'send' | 'delete' | 'share' | 'pay' | 'publish'; untrusted?: boolean; input: Record<string, unknown> }[] } | undefined;
  problem: (connectionId: string, serviceId: string, actionId: string) => string | null;
}

// One row per action of each connected account; the id carries the connection, as the grant key does.
export function serviceActions(f: ServiceFacts): ActionDescriptor[] {
  return f.connections().flatMap((c) => {
    const def = f.definition(c.service);
    return (def?.actions ?? []).map((a): ActionDescriptor => {
      const unavailable = f.problem(c.id, c.service, a.id);
      return { id: `service:${c.id}/${a.id}`, title: `${c.name}: ${a.title}`, summary: a.summary, inputSchema: a.input, needs: ['network', 'secrets'], risk: a.risky ?? null, ...(a.untrusted ? { untrusted: true as const } : {}), ...(unavailable ? { unavailable } : {}) };
    });
  });
}
