// Writes LICENSES.txt: the licence of every production package the installer ships, read from node_modules, and of node.exe.
// Electron's own licences (LICENSE.electron.txt, LICENSES.chromium.html) are added by electron-builder.
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_PACKAGES } from '../../server/src/features/setup/index.ts';
import pin from './node.json' with { type: 'json' };

interface Locked { version?: string; dev?: boolean; license?: string }

export function shippedPackages(root: string): { dir: string; name: string; version: string; license: string }[] {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, Locked> };
  return Object.entries(lock.packages)
    // The agent programs are not shipped; setup downloads them, each with its own licence inside.
    .filter(([key, p]) => key.startsWith('node_modules/') && !p.dev && !Object.values(RUNTIME_PACKAGES).some((n) => key === `node_modules/${n}`) && fs.existsSync(path.join(root, key, 'package.json')))
    .map(([key, p]) => ({ dir: path.join(root, key), name: key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length), version: p.version ?? '', license: p.license ?? 'see the package' }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

const licenceText = (dir: string): string | null => {
  const file = fs.readdirSync(dir).find((f) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(f));
  return file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : null;
};

export function writeLicenses(root: string, out: string): number {
  const packages = shippedPackages(root);
  const parts = [
    'Licences of the parts ERZA ships with.',
    `Node.js ${pin.version} (node.exe, unmodified): MIT and the notices in https://github.com/nodejs/node/blob/v${pin.version}/LICENSE`,
    ...packages.map((p) => `${'='.repeat(72)}\n${p.name} ${p.version} (${p.license})\n\n${licenceText(p.dir) ?? 'No licence file in the package; its package.json names the licence above.'}`),
  ];
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${parts.join('\n\n')}\n`);
  return packages.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const root = path.resolve(import.meta.dirname, '..', '..');
  console.log(`LICENSES.txt lists ${writeLicenses(root, path.join(root, 'desktop', 'build', 'LICENSES.txt'))} packages.`);
}
