import { ArrowLeft } from 'lucide-react';
import { Filter, cx } from '../../shared/ui.tsx';
import { SECTIONS, sectionHref, useSection } from './sections.ts';

// On small screens the sections are a picker in the page; from lg the rail lists them (SettingsRail).
export function SettingsNav({ section }: { section: string }) {
  return (
    <Filter label="Section" className="lg:hidden" all={null} value={section} onChange={(id) => { window.location.hash = sectionHref(id); }}
      options={SECTIONS.map((s) => ({ value: s.id, label: s.label }))} />
  );
}

// Settings takes over the rail: one way back to the app, then the sections, so it reads as a place apart.
export function SettingsRail({ onBack }: { onBack: () => void }) {
  const section = useSection();
  return (
    <div className="space-y-3">
      <button type="button" onClick={onBack}
        className="flex h-8 w-full items-center gap-2.5 rounded-box px-2.5 text-body font-medium text-rail-ink transition-colors hover:bg-rail-hover">
        <ArrowLeft aria-hidden className="size-4 shrink-0 rtl:-scale-x-100" />Back to app
      </button>
      <nav aria-label="Settings sections">
        <h2 className="flex h-6 items-center px-2.5 text-caption font-medium text-rail-muted">Settings</h2>
        <ul className="space-y-0.5">
          {SECTIONS.map((s) => {
            const here = s.id === section;
            return (
              <li key={s.id}>
                <a href={sectionHref(s.id)} aria-current={here ? 'page' : undefined}
                  className={cx('relative flex h-8 items-center rounded-box px-2.5 text-body no-underline transition-colors', here ? 'bg-rail-active font-medium text-rail-ink' : 'text-rail-muted hover:bg-rail-hover hover:text-rail-ink')}>
                  {here && <span aria-hidden className="absolute inset-y-1.5 start-0 w-0.5 rounded-full bg-live" />}
                  {s.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
