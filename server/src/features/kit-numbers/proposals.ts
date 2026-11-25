import fs from 'node:fs';
import path from 'node:path';
import type { KitProposal } from '../../../../contracts/api.ts';

const INBOX = '.agents/proposals/inbox';
const modified = (file: string): string | null => { try { return fs.statSync(file).mtime.toISOString(); } catch { return null; } };

// Read from the files the kit wrote, so the inbox can list them on every poll without starting PowerShell.
export function waitingProposals(projectId: string, root: string, maxChars: number): KitProposal[] {
  const dir = path.join(root, INBOX);
  let names: string[];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort(); } catch { return []; }
  return names.flatMap((name) => {
    let raw: string;
    try { raw = fs.readFileSync(path.join(dir, name), 'utf8').replace(/^﻿/, ''); } catch { return []; }
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
    const field = (key: string) => (front ? new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(front[1])?.[1].trim() ?? null : null);
    const text = (front ? raw.slice(front[0].length) : raw).trim().slice(0, maxChars);
    const first = text.split(/\r?\n/).find((l) => l.trim())?.replace(/^#+\s*/, '').trim() ?? name;
    return [{ projectId, file: `${INBOX}/${name}`, first, text, session: field('session'), created: field('created') ?? modified(path.join(dir, name)), drift: name.startsWith('drift-') }];
  });
}
