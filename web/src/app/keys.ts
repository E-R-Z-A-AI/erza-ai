// A key pressed while writing belongs to the text, not to a shortcut.
export const typing = (e: KeyboardEvent): boolean => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
};

export const PALETTE_EVENT = 'acc-palette';
export const openPalette = (): void => { window.dispatchEvent(new Event(PALETTE_EVENT)); };
