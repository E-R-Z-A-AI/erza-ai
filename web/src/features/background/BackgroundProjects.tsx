import { Ban, CheckCircle2, CircleDashed, Code2 } from 'lucide-react';
import type { AgentProfile } from '../../../../contracts/agents.ts';
import type { BackgroundModelChoice, BackgroundProjectSpend, BackgroundResponse, ConsentDecision, ProjectConsent } from '../../../../contracts/background.ts';
import type { ProjectListItem } from '../../../../contracts/projects.ts';
import type { StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Filter, StateCell, Strip, cx } from '../../shared/ui.tsx';
import { profileOptions } from './BackgroundChoice.tsx';
import { DECISIONS, usd } from './words.ts';

const LOOK: Record<ConsentDecision | 'unasked', StateLook> = {
  allow: { label: 'Allowed', tone: 'ok', icon: CheckCircle2 },
  'code-only': { label: 'Code graph only', tone: 'neutral', icon: Code2 },
  never: { label: 'Never', tone: 'neutral', icon: Ban },
  unasked: { label: 'Not asked yet', tone: 'warn', icon: CircleDashed, hint: 'Nothing runs here until you answer' },
};

interface Props {
  data: BackgroundResponse; projects: ProjectListItem[]; profiles: AgentProfile[]; busy: string | null; spend?: BackgroundProjectSpend;
  answer: (projectId: string, decision: ConsentDecision, model: BackgroundModelChoice) => void;
}

export function BackgroundProjects({ data, projects, profiles, answer, busy, spend }: Props) {
  const spent = new Map((spend?.projects ?? []).map((x) => [x.projectId, x.spentUsd]));
  const consents = new Map<string, ProjectConsent>(data.consents.map((c) => [c.projectId, c]));
  const each = data.setting.choice.kind === 'per-project';
  return (
    <Bay title="Projects" count={projects.length} empty="No project yet." sub="What ERZA may do with each project in the background. Code graph only builds the free code links and never calls a model.">
      {projects.map((p) => {
        const c = consents.get(p.id);
        const look = LOOK[c?.decision ?? 'unasked'];
        const model = c?.model ?? { kind: 'ask' as const };
        const chosen = model.kind === 'profile' ? model.profileId : '';
        return (
          <Strip key={p.id} state={<StateCell look={look} size="sm" />}
            actions={(
              <div role="radiogroup" aria-label={`Background work for ${p.name}`} className="flex flex-wrap gap-1 rounded-box bg-sunk p-1 text-meta">
                {DECISIONS.map((d) => (
                  <button key={d.value} type="button" role="radio" aria-checked={c?.decision === d.value} disabled={busy === p.id} onClick={() => answer(p.id, d.value, model)}
                    className={cx('h-7 rounded-cell px-2.5 font-medium transition-colors', c?.decision === d.value ? 'bg-paper text-ink shadow-card' : 'text-muted hover:text-ink')}>
                    {d.label}
                  </button>
                ))}
              </div>
            )}>
            <div className="min-w-0 flex-1 px-3 py-1.5">
              <Bidi line className="line-clamp-1 text-item">{p.name}</Bidi>
              <div className="text-meta text-muted">{look.label}{spend && spent.has(p.id) && <span data-testid="project-spend"> · {usd(spent.get(p.id) ?? 0)} this month{spend.capUsd !== null ? ` (cap for all projects: ${usd(spend.capUsd)})` : ''}</span>}</div>
              {each && c?.decision === 'allow' && (
                <Filter label={`Model account for ${p.name}`} all="Use the global choice" value={chosen} className="mt-1"
                  onChange={(id) => answer(p.id, 'allow', id ? { kind: 'profile', profileId: id } : { kind: 'ask' })} options={profileOptions(profiles, chosen)} />
              )}
            </div>
          </Strip>
        );
      })}
    </Bay>
  );
}
