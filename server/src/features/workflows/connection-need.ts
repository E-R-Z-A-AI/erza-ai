const PLACEHOLDER = /^\{\{\s*connection(?::\s*([^{}]{1,40}?))?\s*\}\}$/;

export const connectionPlaceholder = (service: string) => `{{connection:${service}}}`;

// The service a step still needs a connection for ('' when it does not say); null when the step already names one.
export function neededConnection(value: unknown): string | null {
  const m = typeof value === 'string' ? PLACEHOLDER.exec(value.trim()) : null;
  return m ? (m[1] ?? '') : null;
}

export const connectionNeed = (service: string) => `needs: connection ${service || 'an MCP connection'}`;
