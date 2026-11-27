// lead: the word opens with a quote, as a string does; quoted: a quote appears anywhere in it.
export interface Word { text: string; quoted: boolean; lead: boolean; subs: string[] }
// stdin: heredoc and here-string bodies the command reads; literal: characters of its heredocs with a quoted delimiter,
// which the shell does not expand; fed: the command line holds a substitution or subexpression; afterSub: the piece begins
// right after a $(...) or `...` closed, so its first word may carry that substitution's result.
export interface Piece { words: Word[]; piped: boolean; stdin: string[]; literal: number; fed: boolean; afterSub: boolean }

// The home folder as POSIX, PowerShell and cmd spell it, a regular-expression source.
export const HOME_SPELLING = String.raw`~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|\$\{env:USERPROFILE\}|%USERPROFILE%|(?:\$env:HOMEDRIVE|\$\{env:HOMEDRIVE\}|%HOMEDRIVE%)?(?:\$env:HOMEPATH|\$\{env:HOMEPATH\}|%HOMEPATH%)`;
export const KEYWORDS =new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!']);
// PowerShell takes these dashes for a parameter's dash, and shells split on these spaces as on a plain one.
const DASHES = /[–—―]/g;
const SPACES = /[   -​  　﻿\v\f]/g;
const HEREDOC = /<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|([^\s;&|<>()'"]+))/y;

export const normalize = (text: string): string => text.replace(/\r\n?/g, '\n').replace(SPACES, ' ').replace(DASHES, '-');

const pathLike = (word: string) => word.includes('/') || /^[a-z]:\\|^\.{1,2}\\|^\\\\/i.test(word);

// A path's last part without a Windows program extension; outside a path a backslash only escapes, as in \rm.
export function cmdName(word: string): string {
  const name = pathLike(word) ? word.split(/[\\/]/).pop() ?? '' : word.replace(/\\/g, '');
  return name.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '');
}

// Shell-like words, joined across quotes as a shell joins them, split into pieces at every chain operator and subshell.
// A heredoc's body goes to the command it feeds; one without its closing line is left to be read as commands.
export function split(text: string): Piece[] {
  const out: Piece[] = [];
  let piece: Piece = { words: [], piped: false, stdin: [], literal: 0, fed: false, afterSub: false };
  const opens: boolean[] = [];
  let tick = false;
  let word = null as Word | null;
  let hereString = false;
  const docs: { end: string; strip: boolean; quoted: boolean; to: Piece }[] = [];
  const part = () => (word ??= { text: '', quoted: false, lead: false, subs: [] });
  const quote = () => { const first = !word; const w = part(); w.quoted = true; if (first) w.lead = true; return w; };
  const endWord = () => {
    if (word && hereString) piece.stdin.push(word.text);
    else if (word) piece.words.push(word);
    word = null;
    hereString = false;
  };
  const endPiece = (pipe: boolean) => { endWord(); if (piece.words.length) out.push(piece); piece = { words: [], piped: pipe, stdin: [], literal: 0, fed: false, afterSub: false }; };
  const bodies = (from: number): number => {
    let at = from;
    for (const doc of docs) {
      const lines: string[] = [];
      let j = at;
      for (;;) {
        const nl = text.indexOf('\n', j);
        const line = text.slice(j, nl < 0 ? text.length : nl);
        if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.end) { const body = lines.join('\n'); doc.to.stdin.push(body); if (doc.quoted) doc.to.literal += body.length; at = nl < 0 ? text.length : nl + 1; break; }
        lines.push(line);
        if (nl < 0) { docs.length = 0; return from; }
        j = nl + 1;
      }
    }
    docs.length = 0;
    return at;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if ((c === '\\' || c === '`') && text[i + 1] === '\n') { i++; endWord(); continue; }
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end < 0 ? text.length : end;
      const w = quote(); w.text += text.slice(i + 1, stop);
      i = stop;
      continue;
    }
    if (c === '"') {
      const w = quote();
      let j = i + 1;
      let raw = '';
      for (; j < text.length && text[j] !== '"'; j++) {
        if ((text[j] === '\\' || text[j] === '`') && (text[j + 1] === '"' || text[j + 1] === '\\')) { raw += text[j + 1]; j++; continue; }
        raw += text[j];
      }
      w.text += raw;
      if (raw.includes('$(') || raw.includes('`')) w.subs.push(raw);
      i = j;
      continue;
    }
    if (c === '$' && text[i + 1] === '{') {
      const end = text.indexOf('}', i);
      const stop = end < 0 ? text.length : end;
      part().text += text.slice(i, stop + 1);
      i = stop;
      continue;
    }
    // cmd reads ^ as an escape of the next character.
    if (c === '^' && text[i + 1] && !/\s/.test(text[i + 1])) { part().text += text[i + 1]; i++; continue; }
    if (two === '<<') {
      if (text[i + 2] === '<') { endWord(); hereString = true; i += 2; continue; }
      HEREDOC.lastIndex = i;
      const m = HEREDOC.exec(text);
      if (m) { endWord(); docs.push({ end: m[2] ?? m[3] ?? m[4], strip: m[1] === '-', quoted: m[4] === undefined, to: piece }); i += m[0].length - 1; continue; }
    }
    if (c === ' ' || c === '\t') { if (!hereString || word) endWord(); continue; }
    if (c === '>' && word && !/^(\d*|&)>?$/.test(word.text)) endWord();
    if (c === '&' && (word?.text.endsWith('>') || text[i + 1] === '>')) { part().text += c; continue; }
    if (c === '|' && word && !word.quoted && word.text.endsWith('>')) { part().text += c; continue; }
    if (['$(', '<(', '>('].includes(two)) { piece.fed = true; endPiece(false); opens.push(true); i++; continue; }
    if (two === '&&' || two === '||') { endPiece(false); i++; continue; }
    if (c === '|') { endPiece(true); continue; }
    if (c === '\n') { endPiece(false); if (docs.length) i = bodies(i + 1) - 1; continue; }
    if (c === '`') { piece.fed = true; endPiece(false); tick = !tick; piece.afterSub = !tick; continue; }
    if (c === '(') { piece.fed = true; endPiece(false); opens.push(false); continue; }
    if (c === ')') { endPiece(false); piece.afterSub = opens.pop() === true; continue; }
    if (';&){}'.includes(c)) { endPiece(false); continue; }
    part().text += c;
  }
  endPiece(false);
  return out;
}

// The words of one plain command, the command's name as cmdName reads it unless written with a path; null for anything a
// shell would read as more than that: a chain, pipe, redirection, subshell, substitution, variable, glob, escape or leading assignment.
export function simpleCommand(command: string): string[] | null {
  const text = normalize(command);
  if (!text.trim() || /[;&|<>`(){}$%*?^\n]|\\[\s'"]/.test(text)) return null;
  const pieces = split(text);
  if (pieces.length !== 1) return null;
  const [first, ...rest] = pieces[0].words;
  if (KEYWORDS.has(first.text) || (!first.quoted && /^[A-Za-z_]\w*=/.test(first.text))) return null;
  return [pathLike(first.text) ? first.text : cmdName(first.text), ...rest.map((w) => w.text)];
}
