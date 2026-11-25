import { Hono } from 'hono';
import type { Artifact, ArtifactChangeResponse, ArtifactOutputsResponse, OutputChange, SessionRecord } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { caseInsensitiveFs, PathError } from '../../shared/paths.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { outputTurns, pickOutputs, type TurnPoint } from './outputs.ts';
import { entryOf, isPreviewable, isSensitiveOnDisk, originResolver, type ArtifactIndex, type FileEntry, type SessionActivity } from './scan.ts';
import { sessionTurns } from './turns.ts';

interface Project { id: string; path: string }
export interface FileChangeFacts { at: string; kind: 'added' | 'changed' | 'deleted' | null; diff: string | null; truncated: boolean; binary: boolean; shown: string | null }
export interface OutputRouteDeps {
  config: Config;
  registry: ProjectRegistry;
  index: ArtifactIndex;
  // Supplied by the composition root, so this feature reaches neither sessions nor restore points.
  sessionActivity: (projectId: string) => SessionActivity[];
  sessionRecords: (projectId: string) => SessionRecord[];
  turnChanges: (project: Project, turns: { sessionId: string; turn: number }[]) => Promise<{ points: Map<string, TurnPoint>; skipped: string | null }>;
  fileChange: (project: Project, pointId: string, file: string, context: number) => Promise<FileChangeFacts>;
}

const KIND: Record<'added' | 'changed' | 'deleted', OutputChange> = { added: 'new', changed: 'changed', deleted: 'deleted' };
export const relativeOf = (raw: string | undefined): string => (raw ?? '').replaceAll('\\', '/');

export function outputRoutes({ config, registry, index, sessionActivity, sessionRecords, turnChanges, fileChange }: OutputRouteDeps): Hono {
  const app = new Hono();

  // What sessions produced lately, turn by turn, each file against the restore point taken before its turn.
  app.get('/api/projects/:id/artifacts/outputs', async (c) => {
    const p = registry.require(c.req.param('id'));
    const { files, truncated, scanned } = index.files(p.path, c.req.query('fresh') === '1');
    const tolerance = config.provenanceToleranceMs;
    const picks = pickOutputs(sessionRecords(p.id).map((r) => sessionTurns(r, p.path)), files, { toleranceMs: tolerance, limit: config.artifactOutputTurns });
    const { points, skipped } = await turnChanges(p, picks.turns.map((t) => ({ sessionId: t.session.id, turn: t.turn.turn })));
    const byKey = new Map(files.map((f) => [caseInsensitiveFs ? f.path.toLowerCase() : f.path, f]));
    const origin = originResolver(p.path, sessionActivity(p.id), tolerance, config.artifactRecentMs);
    const artifact = (f: FileEntry): Artifact => ({ ...f, previewable: isPreviewable(f.path), origin: origin(f) });
    const entry = (rel: string) => byKey.get(caseInsensitiveFs ? rel.toLowerCase() : rel) ?? entryOf(p.path, rel);
    const listed = outputTurns(picks.turns, { entry, artifact, toleranceMs: tolerance, point: (sessionId, turn) => points.get(`${sessionId}:${turn}`) ?? null });
    // Changed while a turn ran yet the same as before it: the turn did not change it after all, so it is the person's.
    const released = listed.flatMap((t) => t.files.filter((f) => f.observed && f.change === 'same').flatMap((f) => entry(f.path) ?? []));
    const turns = listed.map((t) => ({ ...t, files: t.files.filter((f) => !(f.observed && f.change === 'same')) })).filter((t) => t.files.length);
    const yours = [...picks.yours, ...released].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    const missing = turns.some((t) => !t.point);
    return c.json({
      turns, more: picks.more, yours: yours.slice(0, config.artifactYoursShown).map(artifact), yoursTotal: yours.length,
      restore: skipped ?? (missing ? 'No restore point was taken before some of these turns, so what they changed cannot be told for those.' : null),
      scanned, truncated,
    } satisfies ArtifactOutputsResponse);
  });

  // One file against a restore point, as a unified diff with values that look like credentials hidden.
  app.get('/api/projects/:id/artifact/change', async (c) => {
    const p = registry.require(c.req.param('id'));
    const rel = relativeOf(c.req.query('path'));
    if (!rel || isSensitiveOnDisk(p.path, rel)) throw new PathError('This file holds credentials or is not a file of the project; it is never compared or shown.');
    const pointId = c.req.query('point');
    if (!pointId) {
      return c.json({ path: rel, point: null, change: 'unknown', diff: null, truncated: false, redacted: 0, shown: null, reason: 'No restore point was taken before the turn that wrote this file, so there is nothing to compare it with.' } satisfies ArtifactChangeResponse);
    }
    const found = await fileChange(p, pointId, rel, config.artifactDiffContext);
    const safe = found.diff === null ? null : redactSecrets(found.diff);
    const change: OutputChange = found.kind ? KIND[found.kind] : 'same';
    const reason = found.binary ? 'Not a text file, so only whether it changed is shown.' : !found.kind ? 'The same as at the restore point: this turn left it as it was.' : null;
    return c.json({ path: rel, point: { id: pointId, at: found.at }, change, diff: safe?.text ?? null, truncated: found.truncated, redacted: safe?.redacted ?? 0, shown: found.shown, reason } satisfies ArtifactChangeResponse);
  });

  return app;
}
