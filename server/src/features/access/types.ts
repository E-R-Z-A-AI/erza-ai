import type { Context } from 'hono';

export type ActorKind = 'person' | 'agent' | 'apikey' | 'app';
export interface Actor { id: string; kind: ActorKind; instance: string }
export type ScopeKind = 'personal' | 'organisation' | 'client';
export interface Scope { kind: ScopeKind; id: string }
export interface Obligation { kind: 'approval' | 'cap-usd' | 'redact'; value?: string | number }
export interface Decision { allow: boolean; reason: string; obligations: Obligation[] }

export interface Identity { resolve(c: Context): Actor | null }
// Action-only: scope lives on the structured stores (workflows, runs, policy), checked by them, until a server mode is planned.
export interface Authoriser { can(actor: Actor, action: string): Decision }

export interface RouteAccess { action: string }
// Keyed "METHOD /registered/path", the pattern as the router holds it.
export type AccessTable = Record<string, RouteAccess | 'public'>;
