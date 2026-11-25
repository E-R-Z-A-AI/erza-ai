// The installed app's window offers this through its preload; a browser has none.
export interface DesktopBridge { startAtLogin(): Promise<boolean>; setStartAtLogin(on: boolean): Promise<boolean> }
declare global { interface Window { erzaDesktop?: DesktopBridge } }

export const desktopBridge = (): DesktopBridge | null => window.erzaDesktop ?? null;
