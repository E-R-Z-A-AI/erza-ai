import { invocations } from './command-words.ts';

const READERS = new Set(['cat', 'type', 'get-content', 'gc', 'more', 'less', 'head', 'tail', 'bat', 'nl', 'strings', 'xxd', 'od', 'hexdump', 'base64', 'select-string', 'sls', 'grep', 'egrep', 'fgrep', 'rg', 'findstr', 'cp', 'copy', 'copy-item', 'cpi', 'xcopy', 'certutil']);
const SENDERS = new Set(['scp', 'rsync', 'curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'sftp', 'ftp', 'rclone', 'aws', 'gh', 'nc', 'ncat']);
const STDIN = /(?<![<\d])<(?![<(])\s*("[^"]*"|'[^']*'|[^\s|;&<>]+)/g;
const LIMIT = 24;

// The files a command names to read or upload: a reader's words, a sender's words and @file or name=@file, and < file.
// shortcut: every non-option word of such a command counts as a path; a pattern that is not a file is simply not protected.
export function commandReads(command: string | undefined): string[] {
  if (!command) return [];
  const files: string[] = [];
  for (const { cmd, args } of invocations(command)) {
    if (!READERS.has(cmd) && !SENDERS.has(cmd)) continue;
    for (const raw of args) {
      const upload = /^-{0,2}[\w-]*=?@(.+)$/.exec(raw)?.[1];
      const arg = raw.replace(/^-\w+[:=]/, '');
      if (upload) files.push(upload);
      else if (!arg.startsWith('-')) files.push(arg);
    }
  }
  for (const m of command.matchAll(STDIN)) files.push(m[1].replace(/^["']|["']$/g, ''));
  return [...new Set(files.filter(Boolean))].slice(0, LIMIT);
}
