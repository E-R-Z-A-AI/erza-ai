import { useEffect, useRef, useState } from 'react';
import type { ProjectSkillsResponse, SavedSkillSet, SessionStage, SkillChoice, SkillIntentRefinement, SkillRecommendation, SkillSetsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Notice } from '../../shared/ui.tsx';
import { SavedSets, SkillSetSteps } from './SkillSetSteps.tsx';

// onChange(null): the project's skills are not known yet, so the session takes the project's default.
// skillSet: the person picked two or more, so the ids are steps in order; name is the saved set they came from.
export type ChosenSkillSet = { name: string | null };
export interface SessionSkillPickerProps { projectId: string; prompt: string; stage?: SessionStage | null; onChange: (skillIds: string[] | null, skillSet: ChosenSkillSet | null) => void }

function strategyLine(advice: SkillRecommendation, refined: SkillIntentRefinement | null): string {
  if (advice.strategy === 'graph') return 'Suggestions: routing + linked skills';
  if (advice.strategy !== 'intent') return 'Suggestions: routing';
  if (!refined) return 'Suggestions: routing + linked skills, refining by intent…';
  if (refined.fallback) return `Suggestions by words: ${refined.fallback}`;
  return refined.typed ? `Suggested by the Decisions model (${refined.model})` : `Refined by intent (${refined.model})`;
}

// Whether a cloud chat model may read the draft while it is typed; per viewer, so off on every new device.
const CLOUD_KEY = 'acc-skill-draft-cloud';
const readCloud = () => { try { return localStorage.getItem(CLOUD_KEY) === 'on'; } catch { return false; } };
const keepCloud = (on: boolean) => { try { localStorage.setItem(CLOUD_KEY, on ? 'on' : 'off'); } catch { /* not kept */ } };

const MEANING_LABEL: Record<NonNullable<SkillRecommendation['semantic']>['state'], string> = { ready: 'ready', indexing: 'indexing', off: 'off', failed: 'unavailable, using words only' };

export function SessionSkillPicker({ projectId, prompt, stage = null, onChange }: SessionSkillPickerProps) {
  const [enabled, setEnabled] = useState<ProjectSkillsResponse['skills'] | null>(null);
  const [advice, setAdvice] = useState<SkillRecommendation | null>(null);
  const [refined, setRefined] = useState<SkillIntentRefinement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [override, setOverride] = useState<Set<string> | null>(null);
  const [narrowed, setNarrowed] = useState(false);
  const [allowCloud, setAllowCloud] = useState(readCloud);
  const [sets, setSets] = useState<SkillSetsResponse | null>(null);
  const [setName, setSetName] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState(0);
  const touched = useRef(false);
  const ticket = useRef(0);
  // A Set keeps insertion order, so a person's picks are also the order of the steps.
  const choose = (next: Set<string> | null) => { touched.current = true; setNarrowed(false); setOverride(next); setSetName(null); setLeftOut(0); };

  useEffect(() => {
    setOverride(null);
    setNarrowed(false);
    touched.current = false;
    setEnabled(null);
    setSets(null);
    setSetName(null);
    let live = true;
    api<ProjectSkillsResponse>(`/api/projects/${projectId}/skills`).then((r) => { if (live) setEnabled(r.skills); }).catch((e: Error) => { if (live) setError(e.message); });
    api<SkillSetsResponse>(`/api/projects/${projectId}/skill-sets`).then((r) => { if (live) setSets(r); }).catch(() => { /* saved sets are an extra; picking still works */ });
    return () => { live = false; };
  }, [projectId]);

  useEffect(() => {
    if (!prompt.trim()) { setAdvice(null); setRefined(null); return; }
    const mine = ++ticket.current;
    let refineTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      api<SkillRecommendation>(`/api/projects/${projectId}/skills/recommend`, { method: 'POST', body: { prompt, stage } })
        .then((r) => {
          if (mine !== ticket.current) return;
          setAdvice(r); setRefined(null); setError(null);
          if (r.strategy !== 'intent' || prompt.trim().length < settings.skillRefineMinChars) return;
          refineTimer = setTimeout(() => {
            api<SkillIntentRefinement>(`/api/projects/${projectId}/skills/recommend/refine`, { method: 'POST', body: { prompt, stage, allowCloud } })
              .then((x) => {
                if (mine !== ticket.current) return;
                setRefined(x);
                if (x.narrow && !touched.current) { setOverride(new Set(x.chosen.map((c) => c.id))); setNarrowed(true); }
              })
              .catch((e: Error) => { if (mine === ticket.current) setRefined({ chosen: r.chosen, noneNeeded: r.noneNeeded, model: null, fallback: e.message, reason: null, durationMs: 0 }); });
          }, Math.max(0, settings.skillRefineDebounceMs - settings.searchDebounceMs));
        })
        .catch((e: Error) => { if (mine === ticket.current) setError(e.message); });
    }, settings.searchDebounceMs);
    return () => { clearTimeout(timer); clearTimeout(refineTimer); };
  }, [projectId, prompt, stage, allowCloud]);

  const current = refined ?? advice;
  const picks = new Map<string, SkillChoice>((current?.chosen ?? []).map((c) => [c.id, c]));
  const list = enabled ?? [];
  const selected = override ?? new Set(list.map((s) => s.id));
  const names = new Map(list.map((s) => [s.id, s.name]));
  const maxSteps = sets?.maxSteps ?? 0;
  // Only the person's own pick of two or more forms a set; the project default or a suggestion stays a plain list.
  const asSteps = enabled !== null && touched.current && override !== null && override.size >= 2 && override.size <= maxSteps;
  const order = asSteps ? [...override].filter((id) => names.has(id)) : [];
  const ids = enabled ? (asSteps ? order : list.filter((s) => selected.has(s.id)).map((s) => s.id)).join(',') : null;
  const sentSet = asSteps ? setName ?? '' : null;
  const notify = useRef(onChange);
  notify.current = onChange;
  useEffect(() => { notify.current(ids === null ? null : ids ? ids.split(',') : [], sentSet === null ? null : { name: sentSet || null }); }, [ids, sentSet]);

  const reorder = (next: string[]) => { choose(new Set(next)); };
  const useSet = (set: SavedSkillSet) => {
    const kept = set.skills.filter((id) => names.has(id));
    choose(new Set(kept));
    setSetName(set.name);
    setLeftOut(set.skills.length - kept.length);
  };

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    choose(next);
  };

  if (list.length === 0) return error ? <Notice tone="bad" title="Skills">{error}</Notice> : <p className="text-note text-muted">No skills are turned on for this project, so the chat starts without any.</p>;
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-body font-semibold text-muted">Skills for this chat</legend>
      {error && <Notice tone="warn" title="Suggestions unavailable">{error}</Notice>}
      {advice && <p className="text-meta text-muted" role="status">{strategyLine(advice, refined)}</p>}
      {(refined?.held || allowCloud) && (
        <label className="flex items-start gap-2 text-note text-muted">
          <input type="checkbox" className="mt-0.5 size-4" checked={allowCloud} onChange={(e) => { keepCloud(e.target.checked); setAllowCloud(e.target.checked); }} />
          <span>Refine by intent while I type: sends the unsent draft to the chat model{refined?.held ? <> at <Bidi>{refined.held}</Bidi></> : ''}.</span>
        </label>
      )}
      {advice?.semantic && <p className="text-meta text-muted">Suggestions use meaning: {MEANING_LABEL[advice.semantic.state]}{advice.semantic.state === 'indexing' ? ` (${advice.semantic.vectors}/${advice.semantic.skills})` : ''}</p>}
      {narrowed && <p className="flex flex-wrap items-center gap-x-2 text-note text-ink" role="status">{current?.noneNeeded ? 'No skill needed, so none is selected.' : 'Only the suggested skills are selected.'}<button type="button" className="text-live hover:underline" onClick={() => choose(null)}>Use all enabled</button></p>}
      {!narrowed && current?.noneNeeded && <p className="flex flex-wrap items-center gap-x-2 text-note text-ink" role="status">No skill needed: nothing enabled here matches this task.<button type="button" className="text-live hover:underline" onClick={() => choose(new Set())}>Start without skills</button></p>}
      {!narrowed && current && !current.noneNeeded && <p className="flex flex-wrap items-center gap-x-2 text-note text-muted" role="status">Every enabled skill is offered; the ones marked Suggested match this task.<button type="button" className="text-live hover:underline" onClick={() => choose(new Set(picks.keys()))}>Keep only the suggested</button></p>}
      {sets && sets.sets.length > 0 && <SavedSets projectId={projectId} sets={sets.sets} enabled={names} onUse={useSet} onChanged={setSets} />}
      {leftOut > 0 && <p className="text-note text-warn" role="status">{leftOut === 1 ? 'One skill of this set is' : `${leftOut} skills of this set are`} no longer turned on for this project, so the set runs without {leftOut === 1 ? 'it' : 'them'}.</p>}
      {asSteps && sets && (
        <SkillSetSteps projectId={projectId} order={order} names={names} name={setName} nameChars={sets.nameChars} candidates={list.filter((s) => !override.has(s.id)).map((s) => s.id)}
          onOrder={reorder} onSaved={(r, name) => { setSets(r); setSetName(name); }} />
      )}
      {touched.current && override !== null && maxSteps > 0 && override.size > maxSteps && <p className="text-note text-muted" role="status">More than {maxSteps} skills are given as a list, not as ordered steps.</p>}
      <ul className="space-y-1">
        {list.map((s) => {
          const pick = picks.get(s.id);
          return (
            <li key={s.id}>
              <label className="flex items-start gap-2 text-body">
                <input type="checkbox" className="mt-1 size-4" checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
                <span className="min-w-0">
                  <Bidi className="font-medium">{s.name}</Bidi>
                  {pick && <span className="ms-2 rounded-cell bg-live-soft px-1.5 text-meta font-medium text-live">Suggested</span>}
                  {pick && <span className="block text-note text-muted">{pick.reason}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
