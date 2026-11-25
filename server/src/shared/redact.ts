// Values that look like credentials, hidden before a file is shown. A file name says little about what is inside it.
// shortcut: a fixed list of common formats; anything not on it is shown as it is.
const WHOLE = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\bGOCSPX-[A-Za-z0-9_-]{10,}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bhf_[A-Za-z0-9]{30,}\b/g,
  /\bhttps:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9_/-]{20,}/g,
];
// A password inside a connection string: the scheme, user and host stay.
const URL_PASSWORD = /((?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]{1,256}:)([^\s@]{1,256})(@)/gi;
// "password = value", "DB_PASS=value" and the like: the name stays, the value goes. The name ends in the keyword, and
// any prefix is joined with _ or -, so bypass= and token_count= stay. Repeats are bounded to keep this linear.
const ASSIGNED = /((?<![A-Za-z0-9])(?:[a-z0-9]{1,32}[_-]){0,4}(?:pg|mysql)?(?:password|passwd|pass|pwd|secret[_-]?key|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token)(?![A-Za-z0-9])["']?\s*[:=]\s*["']?)([^\s"'`,;]{6,})/gi;
const BEARER = /(\bauthorization\s*:\s*(?:bearer|basic|token)\s+)([A-Za-z0-9._~+/=-]{8,})/gi;
// mysql's -p takes the password joined to it; a lone -p asks for it, and -P is the port.
const MYSQL_P = /(\bmysql(?:dump|admin)?\s(?:[^\n|;&]{0,200}?\s)?-p)([^\s"'`]+)/g;

export function redactSecrets(text: string): { text: string; redacted: number } {
  let redacted = 0;
  let out = text;
  for (const pattern of WHOLE) out = out.replace(pattern, () => { redacted++; return '••• hidden •••'; });
  out = out.replace(URL_PASSWORD, (_, head: string, _secret: string, at: string) => { redacted++; return `${head}•••${at}`; });
  for (const named of [ASSIGNED, BEARER, MYSQL_P]) out = out.replace(named, (_, name: string) => { redacted++; return `${name}•••`; });
  return { text: out, redacted };
}
