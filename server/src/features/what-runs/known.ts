import fs from 'node:fs';
import path from 'node:path';

function sameBytes(a: string, b: string, limit: number): boolean {
  try {
    if (fs.lstatSync(a).isSymbolicLink()) return false;
    const size = fs.statSync(a).size;
    return size <= limit && size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch { return false; }
}

const ordered = (v: unknown): unknown => (Array.isArray(v) ? v.map(ordered) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== '$schema').sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, ordered(x)])) : v);

// The kit's installer writes its JSON files again, so those are the kit's own when they hold the same data.
function sameData(a: string, b: string, limit: number): boolean {
  try {
    if (fs.lstatSync(a).isSymbolicLink() || fs.statSync(a).size > limit) return false;
    const read = (file: string) => JSON.stringify(ordered(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))));
    return read(a) === read(b);
  } catch { return false; }
}

function listFiles(dir: string, prefix: string, into: string[]): string[] {
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return into; }
  for (const e of entries) {
    const rel = `${prefix}/${e.name}`;
    if (e.isDirectory()) listFiles(path.join(dir, e.name), rel, into);
    else if (e.isFile()) into.push(rel);
  }
  return into;
}

// The wiring the vendored Agent Harness Kit installs per runtime: its settings file and every script that file calls.
const WIRING = { claude: ['.claude/settings.json', '.claude/hooks', '.claude/scripts'], codex: ['.codex'] } as const;

// Whether a project file is the kit's own: byte for byte, or the same data for a JSON file. Reads only; the kit folder is ERZA's or the person's own.
export class KitMatch {
  private readonly dir: string;
  private readonly limit: number;
  private wiring = new Map<string, string[]>();

  constructor(kitDir: string, limitBytes: number) {
    this.dir = path.join(kitDir, 'kit');
    this.limit = limitBytes;
  }

  identical(root: string, rel: string): boolean {
    const [mine, kit] = [path.join(root, rel), path.join(this.dir, rel)];
    return sameBytes(mine, kit, this.limit) || (rel.endsWith('.json') && sameData(mine, kit, this.limit));
  }

  // The settings file alone is not enough: a copy next to a changed hook script would start that script.
  wiringIdentical(root: string, runtime: keyof typeof WIRING): boolean {
    let files = this.wiring.get(runtime);
    if (!files) {
      files = WIRING[runtime].flatMap((entry) => (fs.existsSync(path.join(this.dir, entry)) && fs.statSync(path.join(this.dir, entry)).isDirectory() ? listFiles(path.join(this.dir, entry), entry, []) : [entry]));
      this.wiring.set(runtime, files);
    }
    return files.length > 0 && files.every((rel) => this.identical(root, rel));
  }
}
