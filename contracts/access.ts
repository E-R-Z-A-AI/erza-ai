// What the signed-in caller may do, by scope and resource type, so the UI can hide what it cannot do.
export interface CapabilitiesResponse {
  actor: { id: string; kind: string };
  scopes: { scope: { kind: string; id: string }; resources: Record<string, string[]> }[];
}
