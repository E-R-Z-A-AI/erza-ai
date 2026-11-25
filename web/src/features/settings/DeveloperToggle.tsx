export function DeveloperToggle({ on, onChange, hidden }: { on: boolean; onChange: (on: boolean) => void; hidden: number }) {
  return (
    <label className="flex items-center gap-2 pb-2 text-body text-ink">
      <input type="checkbox" className="size-4" checked={on} onChange={(e) => onChange(e.target.checked)} />
      Show developer settings
      {!on && hidden > 0 && <span className="text-faint">{hidden} hidden</span>}
    </label>
  );
}
