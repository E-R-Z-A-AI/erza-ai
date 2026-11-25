import type { ProjectLinks } from './scopes.ts';

export type ConnectionAuthKind = 'oauth2' | 'api_key' | 'bearer' | 'basic' | 'aws_sigv4' | 'none';
export type TokenState = 'ok' | 'expiring' | 'expired' | 'reconnect' | 'none';

export interface ConnectionView {
  id: string; service: string; name: string; auth: ConnectionAuthKind; settings: Record<string, string>; scopes: string[]; createdAt: string;
  // null: usable in every project; a list: only those.
  projects?: ProjectLinks;
  tokenState: TokenState; expiresAt: number | null; reason: string | null; hasSigningSecret: boolean; hasVerifyToken: boolean; webhookPath: string | null;
}

export interface ServiceView {
  id: string; name: string; category: string; icon: string; brand: string | null; docs: string; summary: string | null; auth: ConnectionAuthKind;
  settings: { key: string; label: string; example: string | null; optional: boolean }[]; credentials: { key: string; label: string; secret: boolean }[];
  actions: { id: string; title: string; summary: string; risky: string | null; scopes: string[] }[];
  triggers: { id: string; title: string; summary: string; kind: string; scopes: string[] }[];
  setup: { console: string; steps: string[] } | null; appSet: boolean; signingSecret: { label: string; help: string } | null; verifyToken: { label: string; help: string } | null; imported: boolean; hosts: string[];
}

export interface ConnectionsResponse { services: ServiceView[]; connections: ConnectionView[]; redirectUri: string; placementsUnread?: true }
export interface ServiceImportPreview { service: Record<string, unknown> & { id: string; name: string; actions: { id: string; title: string; risky?: string }[] }; notes: string[] }
