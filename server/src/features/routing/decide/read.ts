import path from 'node:path';
import { WORK_SIZES, type RoutingPolicy, type TaskKind, type WorkRequest, type WorkSize } from '../../../../../contracts/api.ts';
import { classifyTask } from '../kinds.ts';
import { riskFlags } from '../risk.ts';
import { rankOf } from '../policy/tiers.ts';
import type { Read, RouterDeps } from './types.ts';

const FROM_STAGE_TEXT = 'you said what kind of work it is';
const UNTRUSTED_FLOOR: WorkSize = 'M';

const upTo = (limits: number[], value: number): WorkSize => { const i = limits.findIndex((l) => value <= l); return WORK_SIZES[i < 0 ? WORK_SIZES.length - 1 : i]!; };
const biggest = (a: WorkSize, b: WorkSize): WorkSize => (WORK_SIZES.indexOf(b) > WORK_SIZES.indexOf(a) ? b : a);

export function sizeOf(req: WorkRequest, deps: RouterDeps): { size: WorkSize; why: string } {
  const c = deps.config;
  if (req.estimate?.usd != null) return { size: upTo(c.routingSizeUsd, req.estimate.usd), why: `its estimate is about $${req.estimate.usd.toFixed(2)}` };
  const files = req.files ?? req.writes?.length ?? 0;
  if (files > 0) return { size: upTo(c.routingSizeFiles, files), why: `it involves ${files} file${files === 1 ? '' : 's'}` };
  const length = req.text.trim().length;
  if (length > 0) return { size: upTo(c.routingSizeChars, length), why: `the request is ${length} characters long` };
  return { size: UNTRUSTED_FLOOR, why: 'there is nothing to size it by yet' };
}

function isCritical(req: WorkRequest, policy: RoutingPolicy, riskCount: number, deps: RouterDeps): boolean {
  if (riskCount > 0) return true;
  return (req.writes ?? []).some((w) => deps.protects(req.projectId, w) || policy.criticalPaths.some((g) => path.matchesGlob(w.replaceAll('\\', '/'), g)));
}

// Text only ever raises a reading when it came from outside: kind unknown and size M are the floor of what it can claim.
export function readWork(req: WorkRequest, policy: RoutingPolicy, deps: RouterDeps): Read {
  const classified = req.kind ? { kind: req.kind, why: FROM_STAGE_TEXT } : classifyTask(req.text, req.stage, deps.config.autoWords);
  const risk = riskFlags(req.text, deps.config.riskWords);
  const sized = sizeOf(req, deps);
  const critical = isCritical(req, policy, risk.length, deps);
  const domain = req.domain !== undefined ? req.domain : deps.domain(req.projectId, req.text);
  if (req.trusted) return { kind: classified.kind, kindWhy: classified.why, size: sized.size, sizeWhy: sized.why, critical, domain, risk };
  const base: TaskKind = req.kind ?? 'unknown';
  const stronger = (k: TaskKind) => rankOf(policy, policy.table[k][sized.size]) > rankOf(policy, policy.table[base][sized.size]);
  const kind = stronger(classified.kind) ? classified.kind : base;
  return { kind, kindWhy: kind === classified.kind ? classified.why : 'the text came from outside, so it cannot lower the reading', size: biggest(sized.size, UNTRUSTED_FLOOR), sizeWhy: sized.why, critical, domain, risk };
}
