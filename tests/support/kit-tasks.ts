import fs from 'node:fs';
import path from 'node:path';

export function writeKitTask(root: string, o: { scope?: string; id: string; state: string; title?: string; done?: boolean; accept?: string[]; needs?: string[]; report?: string; writes?: string[] }): void {
  const scope = o.scope ?? 'S-001';
  const dir = path.join(root, '.agents', 'tasks', ...(o.done ? ['done'] : []), `${scope}-demo`, `${o.id}-job`);
  fs.mkdirSync(dir, { recursive: true });
  const accept = (o.accept ?? []).map((a) => `- ${a}`).join('\n');
  fs.writeFileSync(path.join(dir, 'CONTRACT.md'), `---\nid: ${o.id}\nscope: ${scope}\ntitle: ${o.title ?? 'Do the job'}\nstate: ${o.state}\nowner: dana\n${o.needs ? `needs: [${o.needs.join(', ')}]\n` : ''}${o.writes ? `writes: [${o.writes.join(', ')}]\n` : ''}---\n\n## Goal\nx\n\n## Acceptance\n${accept}\n`);
  if (o.report) fs.writeFileSync(path.join(dir, 'REPORT.md'), o.report);
}
