const INTERPRETER = /^(python[\d.]*|py|node|deno|bun|perl|ruby|php)$/;
export const isInterpreter = (name: string) => INTERPRETER.test(name);

const PY_SAFE = new Set(['io', 'os', 're', 'sys', 'json', 'pathlib', 'shutil', 'glob', 'datetime', 'time', 'csv', 'textwrap', 'collections', 'itertools', 'functools', 'typing', 'math', 'hashlib', 'base64', 'argparse', 'string', 'tempfile', 'difflib', 'fnmatch', 'codecs', 'unicodedata', 'pprint', 'dataclasses', 'enum', 'random', 'uuid', 'copy', 'struct', 'zipfile', 'tarfile', 'stat', 'errno', 'operator', 'decimal', 'statistics', 'html', 'ast']);
const NODE_SAFE = new Set(['fs', 'fs/promises', 'path', 'os', 'util', 'url', 'crypto', 'assert', 'readline', 'stream', 'buffer', 'events', 'string_decoder', 'zlib']);
const PY_IMPORT = /(?:^|[;"'])[ \t]*(?:from\s+([\w.]+)\s+import\b|import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*))/gm;
const NODE_MODULE = /(?:\brequire\s*\(|\bimport\s*\(|\bfrom\s+|\bimport\s+)\s*(['"])([^'"]+)\1/g;
// Words that start another program, build code at run time or open a connection, in any of the interpreters.
const REACHES = /\b(?:subprocess|os\.system|os\.popen|os\.(?:exec|spawn)\w*|child_process|execa|importlib|ctypes|__import__|Deno\.(?:run|Command|connect|listen)|Bun\.(?:spawn|\$)|(?:Net|IO)::\w+|LWP|open-uri|socket|XMLHttpRequest|WebSocket)\b|\b(?:popen|spawn(?:Sync)?|shell_exec|passthru|proc_open|eval|exec(?:Sync|File)?|compile|Function|fetch|getaddrinfo|gethostby\w+|fsockopen|file_get_contents|system)\s*\(/;

// Whether a script's text can start a program or reach the network; plain file editing cannot.
// shortcut: Python and Node imports are checked against a short list of safe built-ins, other languages by their process and network words; a bare URL in text is not a capability.
export function scriptCanReachNetwork(code: string, interpreter = ''): boolean {
  if (REACHES.test(code) || (/^(perl|ruby|php)/.test(interpreter) && code.includes('`'))) return true;
  for (const m of code.matchAll(PY_IMPORT)) {
    const names = m[1] ? [m[1]] : m[2].split(',').map((n) => n.trim().split(/\s+/)[0]);
    if (names.some((n) => !PY_SAFE.has(n.split('.')[0]))) return true;
  }
  for (const m of code.matchAll(NODE_MODULE)) if (!m[2].startsWith('.') && !NODE_SAFE.has(m[2].replace(/^node:/, ''))) return true;
  return /\brequire\s*\(\s*[^'"\s]/.test(code);
}
