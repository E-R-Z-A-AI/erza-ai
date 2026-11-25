import { Menu, Tray } from 'electron';

export interface TrayActions {
  open: () => void;
  startAtLogin: () => boolean;
  setStartAtLogin: (on: boolean) => void;
  // Phase 2 brings the update feed; until then this opens the app's own update panel.
  checkUpdates: () => void;
  openLogs: () => void;
  quit: () => void;
}

export function createTray(icon: string, version: string, actions: TrayActions): Tray {
  const tray = new Tray(icon);
  tray.setToolTip(`ERZA ${version}`);
  const menu = () => Menu.buildFromTemplate([
    { label: 'Open ERZA', click: actions.open },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: actions.startAtLogin(), click: (item) => actions.setStartAtLogin(item.checked) },
    { label: 'Check for updates', click: actions.checkUpdates },
    { label: 'Open the logs folder', click: actions.openLogs },
    { type: 'separator' },
    { label: 'Quit ERZA', click: actions.quit },
  ]);
  tray.setContextMenu(menu());
  // Rebuilt on open, so the Start with Windows tick matches a change made from setup.
  tray.on('right-click', () => tray.setContextMenu(menu()));
  tray.on('click', actions.open);
  return tray;
}
