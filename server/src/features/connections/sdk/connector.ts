import type { ServiceDefinition } from '../definition.ts';

export type SecretName = 'key' | 'token' | 'username' | 'password' | 'access';

export interface ConnectorSocket {
  readonly host: string;
  write(data: Uint8Array | string): Promise<void>;
  // null at the end of the stream.
  read(max: number): Promise<Uint8Array | null>;
  // STARTTLS: the same socket continues encrypted, verified against the declared host name.
  upgradeTls(): Promise<void>;
  close(): void;
}

export interface NetResponse { status: number; headers: (name: string) => string | undefined; body: unknown }

export interface NetGateway {
  // HTTPS to a declared host only; redirects are returned, never followed.
  fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<NetResponse>;
  // A declared host only; tls 'off' only for a private address of a service that allows private hosts.
  connect(target: { host: string; port: number; tls: 'implicit' | 'starttls' | 'off' }): Promise<ConnectorSocket>;
}

export interface ConnectorContext {
  readonly connectionId: string;
  readonly settings: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly net: NetGateway;
  readonly limits: { sendBytes: number; items: number; pollMs: number };
  // Only the names the service's auth kind lists; the first read in a call is audited.
  secret(name: SecretName): string;
  // A token derived inside the call (a Page token): hidden from the output, errors and logs from now on.
  conceal(value: string): void;
  log(line: string): void;
}

export type ConnectorResult = { output: unknown } | { stream: AsyncIterable<unknown> };

export interface CodeConnector {
  readonly definition: ServiceDefinition;
  run(action: string, input: Record<string, unknown>, ctx: ConnectorContext): Promise<ConnectorResult>;
  // Polling triggers only; 'gone' makes the Poller start over quietly, as a 410 does.
  poll?(trigger: string, cursor: string | undefined, ctx: ConnectorContext): Promise<{ items: unknown[]; next?: string } | 'gone'>;
}
