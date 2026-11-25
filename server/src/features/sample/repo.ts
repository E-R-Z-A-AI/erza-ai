import fs from 'node:fs';
import path from 'node:path';

export const MARKER = '.erza-sample';

const FILES: Record<string, string> = {
  'README.md': '# Sample: cafe orders\n\nA tiny order-totals library for a cafe. ERZA made this folder for the sample project; nothing in it is a real project.\n',
  'package.json': '{\n  "name": "cafe-orders",\n  "private": true,\n  "type": "module"\n}\n',
  'src/menu.ts': 'export const MENU = { espresso: 3.0, latte: 4.5, croissant: 3.75 } as const;\n',
  'src/orders.ts': "import { MENU } from './menu.ts';\n\nexport function totalOf(items: (keyof typeof MENU)[], taxRate = 0.1): number {\n  const net = items.reduce((sum, item) => sum + MENU[item], 0);\n  return Math.round(net * (1 + taxRate) * 100) / 100;\n}\n",
  '.agents/specs/S-0001-order-totals.md': '# S-0001 Order totals\n\nAn order total is the sum of its items plus tax, rounded to the cent.\n',
  '.agents/tasks/S-0001/T-0001-total-with-tax.md': '# T-0001 Total with tax\n\nState: done\n\nAccept: totalOf adds tax and rounds to the cent.\n',
  '.agents/tasks/S-0001/T-0002-split-bills.md': '# T-0002 Split bills\n\nState: ready\n\nAccept: a split bill adds up to the order total.\n',
  '.agents/decisions/D-0001-round-once.md': '# D-0001 Round once\n\nRound the total once at the end, never per item, so splits stay explainable.\n',
};

export function writeRepo(folder: string, id: string): void {
  for (const [name, text] of Object.entries(FILES)) {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  fs.writeFileSync(path.join(folder, MARKER), JSON.stringify({ id }));
}

export function ownsFolder(folder: string, id: string): boolean {
  try { return (JSON.parse(fs.readFileSync(path.join(folder, MARKER), 'utf8')) as { id?: string }).id === id; } catch { return false; }
}
