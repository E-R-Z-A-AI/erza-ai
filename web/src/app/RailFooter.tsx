import { AlertTriangle, CheckCircle2, CircleDashed, Monitor, Moon, Sun } from 'lucide-react';
import type { HealthResponse } from '../../../contracts/api.ts';
import { useAgentsState } from '../features/agents/index.ts';
import { RailUpdate } from '../features/update/index.ts';
import { CopyButton } from '../shared/CopyButton.tsx';
import { cx } from '../shared/ui.tsx';
import type { Theme } from './preferences.ts';
import { readinessLook } from './readiness.ts';

const THEMES = [['system', Monitor], ['light', Sun], ['dark', Moon]] as const;

interface Props { compact: boolean; health: HealthResponse | null; healthError: string | null; theme: Theme; onTheme: (t: Theme) => void; onOpenSettings: () => void; quiet?: boolean }

export function RailFooter({ compact, health, healthError, theme, onTheme, onOpenSettings, quiet = false }: Props) {
  const agents = health ? health.providers.map((p) => ({ id: p.id, label: p.name, inUse: p.inUse, ...p.tool })) : [];
  const runtimes = health ? [...agents, ...health.tools] : [];
  const counted = (t: { found: boolean; inUse?: boolean }) => !t.found && t.inUse !== false;
  const look = readinessLook(healthError, useAgentsState(health));
  // quiet: the screen on show already says it in full.
  const warn = look.warn && !quiet;
  const readiness = quiet && look.warn && !healthError ? 'Agents' : look.label;
  return (
    <div className={cx('flex shrink-0 gap-2 pb-1', compact ? 'flex-col' : 'flex-wrap items-center px-1')}>
      <RailUpdate compact={compact} onOpen={onOpenSettings} />
      {(healthError || runtimes.length > 0) && (
        <details className={cx('group relative min-w-0 text-meta', compact ? 'w-full' : 'flex-[1_1_9.5rem]')}>
          <summary data-volatile title={compact ? readiness : undefined}
            className={cx('flex cursor-pointer items-center gap-2 rounded-box py-1 select-none hover:bg-rail-hover', compact ? 'justify-center' : 'px-1.5', warn ? 'text-rail-bad' : 'text-rail-muted')}>
            {warn ? <AlertTriangle aria-hidden className="size-4 shrink-0" /> : look.label === 'Agents ready' ? <CheckCircle2 aria-hidden className="size-4 shrink-0" /> : <CircleDashed aria-hidden className="size-4 shrink-0" />}
            <span className={cx('truncate', compact && 'sr-only')}>{readiness}</span>
          </summary>
          <div className="absolute bottom-full start-0 z-40 mb-2 w-[min(20rem,calc(100vw-2rem))] space-y-1.5 rounded-panel bg-bubble p-2.5 shadow-pop">
            {healthError && <div className="text-rail-bad">{healthError}</div>}
            {runtimes.map((t) => (
              <div key={t.id} title={t.path ?? undefined}>
                <div className="flex justify-between gap-2">
                  <span className="truncate text-rail-muted">{t.label}</span>
                  <span className={cx('shrink-0 tabular-nums', t.found ? 'text-rail-ink' : counted(t) ? 'text-rail-bad' : 'text-rail-muted')}>{t.found ? (t.version?.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? 'found') : counted(t) ? 'not installed' : 'not installed (optional)'}</span>
                </div>
                {!t.found && t.fix && (
                  <div className="mt-0.5 flex items-start gap-1">
                    <span className="min-w-0 flex-1 break-words text-note text-rail-ink">{t.fix}</span>
                    <CopyButton text={t.fix} label={`Copy how to install ${t.label}`} className="shrink-0 text-rail-muted hover:bg-rail-hover hover:text-rail-ink" />
                  </div>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      {!compact && (
        <div role="radiogroup" aria-label="Theme" className="flex shrink-0 rounded-box bg-rail-raised p-0.5">
          {THEMES.map(([t, Icon]) => (
            <button key={t} type="button" role="radio" aria-checked={theme === t} aria-label={`${t} theme`} onClick={() => onTheme(t)}
              className={cx('flex size-7 items-center justify-center rounded-cell transition-colors', theme === t ? 'bg-rail-active text-rail-ink' : 'text-rail-muted hover:text-rail-ink')}>
              <Icon aria-hidden className="size-4" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
