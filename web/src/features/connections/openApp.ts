const KEY = 'erza.openApp';

// Another screen asks Apps to open on one service; read once, so a later visit opens the plain list.
export function openApp(service: string | null): void { try { sessionStorage.setItem(KEY, service ?? ''); } catch { /* opens the list */ } }
export function takeOpenApp(): string | null {
  try { const v = sessionStorage.getItem(KEY); sessionStorage.removeItem(KEY); return v || null; } catch { return null; }
}
