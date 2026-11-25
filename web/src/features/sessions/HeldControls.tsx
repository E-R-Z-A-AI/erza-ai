import { useId, type ReactNode } from 'react';

// held: every control inside is disabled (announced, skipped by Tab) while keeping its value, so letting go restores it.
export function HeldControls({ held, reason, children }: { held: boolean; reason: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <fieldset disabled={held} aria-describedby={held ? id : undefined} className="m-0 flex max-w-full min-w-0 flex-wrap items-center gap-1.5 border-0 p-0 disabled:opacity-55">
        {children}
      </fieldset>
      {held && <p id={id} className="basis-full px-1 text-meta text-muted">{reason}</p>}
    </>
  );
}
