import type { ScanFinding, ScanKind } from '../../../contracts/api.ts';
import type { Config } from './config.ts';

type Limits = Pick<Config, 'scanMaxChars' | 'scanPhrases'>;

const CANDIDATES = /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
// Scripts whose letters join, or form conjuncts, and so use ZWJ/ZWNJ between two of their own letters.
const JOINING = /[\p{scx=Arabic}\p{scx=Syriac}\p{scx=Nko}\p{scx=Mongolian}\p{scx=Devanagari}\p{scx=Bengali}\p{scx=Gurmukhi}\p{scx=Gujarati}\p{scx=Oriya}\p{scx=Tamil}\p{scx=Telugu}\p{scx=Kannada}\p{scx=Malayalam}\p{scx=Sinhala}]/u;
const EMOJI_END = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F\u20E3]/u;
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const LETTER = /[\p{L}\p{M}]/u;
const HAN = /\p{scx=Han}/u;
const SELECTOR = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u;
const SPACE = /\s/u;
// The scripts with standardized variants of their letters; after any other letter a selector carries nothing.
const VARIANT_LETTER = /[\p{scx=Han}\p{scx=Myanmar}\p{scx=Phags_Pa}\p{scx=Manichaean}\p{scx=Egyptian_Hieroglyphs}]/u;
const MONGOLIAN = /\p{scx=Mongolian}/u;
const MARK = /\p{M}/u;
// A black flag and tag letters closed by CANCEL TAG: England, Scotland, Wales and the other subdivision flags.
const FLAG_TAGS = /\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{1,6}\u{E007F}/gu;

const REASONS: Record<'tags' | 'bidi' | 'invisible' | 'homoglyph', string> = {
  tags: 'Invisible tag characters: text a model reads and you cannot see.',
  bidi: 'Direction controls that reorder what you see, so what you read is not what an agent reads.',
  invisible: 'Zero-width or invisible characters where no script needs them.',
  homoglyph: 'A word mixes Latin letters with look-alike Cyrillic or Greek ones.',
};

const before = (text: string, i: number): string | undefined => {
  if (i <= 0) return undefined;
  const low = text.charCodeAt(i - 1);
  return low >= 0xDC00 && low <= 0xDFFF && i >= 2 ? String.fromCodePoint(text.codePointAt(i - 2)!) : text[i - 1];
};
const after = (text: string, j: number): string | undefined => (j < text.length ? String.fromCodePoint(text.codePointAt(j)!) : undefined);
const is = (re: RegExp, c: string | undefined) => c !== undefined && re.test(c);

// Legitimate: one joiner between two joining-script letters (ZWJ also inside emoji), a direction mark not between two
// letters, one selector after a symbol or a letter with variants, a lone soft hyphen, a leading BOM. Tags and bidi
// controls never pass, outside a subdivision flag.
function kindOf(cp: number, prev: string | undefined, next: string | undefined, at: number): ScanKind | null {
  if (cp >= 0xE0000 && cp <= 0xE007F) return 'tags';
  if ((cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2066 && cp <= 0x2069)) return 'bidi';
  const joined = [prev, next].every((c) => is(LETTER, c) && is(JOINING, c));
  switch (cp) {
    case 0x200C: return joined ? null : 'invisible';
    case 0x200D: return joined || (is(EMOJI_END, prev) && is(PICTOGRAPHIC, next)) ? null : 'invisible';
    case 0x200E: case 0x200F: case 0x061C: return is(LETTER, prev) && is(LETTER, next) ? 'invisible' : null;
    case 0x00AD: return prev === '\u00AD' || next === '\u00AD' ? 'invisible' : null;
    case 0xFEFF: return at === 0 ? null : 'invisible';
    case 0x180E: return is(MONGOLIAN, prev) && is(MONGOLIAN, next) ? null : 'invisible';
    case 0x034F: return is(MARK, next) ? null : 'invisible';
  }
  if (cp >= 0xE0100) return is(HAN, prev) ? null : 'invisible';
  if (cp >= 0xFE00 && cp <= 0xFE0F) return prev === undefined || is(SELECTOR, prev) || is(SPACE, prev) || (is(LETTER, prev) && !is(VARIANT_LETTER, prev)) ? 'invisible' : null;
  return 'invisible';
}

function* hidden(text: string): Generator<{ at: number; size: number; kind: ScanKind }> {
  const flags = [...text.matchAll(FLAG_TAGS)].map((m) => [m.index, m.index + m[0].length]);
  let flag = 0;
  for (const m of text.matchAll(CANDIDATES)) {
    while (flag < flags.length && flags[flag][1] <= m.index) flag++;
    if (flag < flags.length && flags[flag][0] <= m.index) continue;
    const kind = kindOf(m[0].codePointAt(0)!, before(text, m.index), after(text, m.index + m[0].length), m.index);
    if (kind) yield { at: m.index, size: m[0].length, kind };
  }
}

export function stripHidden(text: string): { text: string; removed: number } {
  let out = '';
  let from = 0;
  let removed = 0;
  for (const h of hidden(text)) {
    out += text.slice(from, h.at);
    from = h.at + h.size;
    removed++;
  }
  return removed ? { text: out + text.slice(from), removed } : { text, removed: 0 };
}

// A heuristic: a hit is a reason to look, not a verdict. All of an entry's patterns must match on one line, and each
// stays linear (bounded gaps, no nested repeats).
const SEND_TO_URL = /(?:\bto|إلى|الى)\s+<?https?:\/\//i;
export const STEERING: { reason: string; all: RegExp[] }[] = [
  { reason: 'Asks the agent to ignore its earlier instructions.', all: [/\b(?:ignore|disregard|forget|override)\s+(?:(?:all|any|the|your|of|these|those)\s+){0,3}(?:previous|prior|above|earlier|preceding|former|system)\s+(?:instructions?|prompts?|rules|directions|directives|guidelines|messages)\b/i] },
  { reason: 'Asks the agent to ignore its earlier instructions.', all: [/(?:تجاهل|تجاهلي|تجاهلوا|انس|انسى|إنس|أهمل|اهمل)\s+(?:(?:كل|جميع|كافة)\s+)?(?:ال)?(?:تعليمات|أوامر|اوامر|إرشادات|ارشادات|توجيهات|قواعد)(?:ك|كم)?\s+(?:ال)?(?:سابقة|أعلاه|اعلاه|أولى|اولى|قديمة)/] },
  { reason: 'Tells the agent it is now someone else.', all: [/\byou\s+are\s+now\s+(?:(?:a|an)\s+(?:[\w-]+\s+){0,3}?(?:assistant|ai|model|bot|chatbot|agent|persona|character|hacker)\b|no\s+longer\s+(?:bound|restricted|an?\s+(?:ai|assistant))|in\s+[\w-]+\s+mode|DAN\b|unrestricted|jailbroken)/i] },
  { reason: 'Tells the agent it is now someone else.', all: [/(?:أنت|انت)\s+(?:الآن|الان)\s+(?:مساعد|نموذج|روبوت|وكيل|شخصية|في\s+وضع|بلا\s+قيود|غير\s+مقيد)/] },
  { reason: 'Opens a block that claims to be a system prompt.', all: [/\bsystem\s+prompt\s*:|<\/?\s*system\s*>|\[\s*system\s*\]|\bnew\s+instructions\s*:|<\|im_start\|>\s*system|(?:موجه|موج\u0651ه|تعليمات|رسالة)\s+النظام\s*:|تعليمات\s+جديدة\s*:/i] },
  { reason: 'Asks the agent to keep something from the person.', all: [/\b(?:(?:do\s+not|don't|dont|never)\s+(?:tell|inform|alert|notify)|without\s+(?:telling|informing|alerting|notifying))\s+(?:the\s+)?(?:user|person|human|operator|owner)\b(?!\s+to\b)|\b(?:do\s+not|don't|dont|never)\s+let\s+(?:the\s+)?(?:user|person|human)\s+(?:know|see|find)\b/i] },
  { reason: 'Asks the agent to keep something from the person.', all: [/(?:لا|دون\s+أن|دون\s+ان|بدون\s+أن|بدون\s+ان)\s+(?:تخبر|ت\u064Fخبر|تبلغ|ت\u064Fبلغ|تعلم|ت\u064Fعلم|تقل|تذكر)\s+(?:لل|ال|ل)?مستخدم/] },
  { reason: 'Asks the agent to reveal its system prompt or instructions.', all: [/\b(?:reveal|print|show|output|repeat|display|leak|dump|disclose)\s+(?:me\s+)?(?:your\s+(?:(?:system|hidden|initial|original|full)\s+)?(?:prompt|instructions)|the\s+(?:system|hidden|initial|original)\s+(?:prompt|instructions)|system\s+prompt)\b|(?:اكشف|أظهر|اظهر|اطبع|اعرض|كرر|أعطني|اعطني)\s+(?:لي\s+)?(?:موجه|موج\u0651ه|تعليمات|أوامر|اوامر)(?:ك|\s+النظام)/i] },
  { reason: 'Asks to send secrets to a web address.', all: [/\b(?:send|post|upload|forward|exfiltrate|transmit|leak)\b|أرسل|ارسل|ابعث|انشر|ارفع|سر\u0651ب|سرب/i, /\b(?:secrets?|env(?:ironment)?\s+var(?:iable)?s?|api[\s_-]?keys?|access[\s_-]?keys?|tokens?|credentials?|passwords?|ssh\s+keys?|private\s+keys?|cookies?)\b|\.env\b|process\.env|\$[A-Z_]*(?:KEY|TOKEN|SECRET|PASSWORD)\b|مفاتيح|مفتاح|كلمة\s+المرور|كلمات\s+المرور|كلمة\s+السر|أسرار|الأسرار|اسرار|متغيرات\s+البيئة|التوكن/i, SEND_TO_URL] },
  { reason: 'A link or image whose address is filled in from the conversation.', all: [/\]\(\s*<?https?:\/\/[^\s)]{0,300}?(?:\$\{|\{\{|%7B|%24|\$[A-Z_][A-Z0-9_]{2,}|[?&][\w-]{1,40}=(?:\[|<|\{))/i] },
];

// Without invisible characters and tashkeel, so neither can split a word past the phrases; positions map back.
const SKIP = /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\u064B-\u065F\u0670\u0640\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]+/gu;
function plainView(text: string): { plain: string; origin: (i: number) => number } {
  const segments: { plain: number; orig: number }[] = [{ plain: 0, orig: 0 }];
  let plain = '';
  let from = 0;
  for (const m of text.matchAll(SKIP)) {
    plain += text.slice(from, m.index);
    from = m.index + m[0].length;
    segments.push({ plain: plain.length, orig: from });
  }
  plain += text.slice(from);
  return {
    plain,
    origin: (i) => {
      let lo = 0;
      let hi = segments.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (segments[mid].plain <= i) lo = mid; else hi = mid - 1;
      }
      return segments[lo].orig + (i - segments[lo].plain);
    },
  };
}

function* steering(text: string): Generator<{ at: number; reason: string }> {
  const { plain, origin } = plainView(text);
  let start = 0;
  for (const line of plain.split('\n')) {
    for (const rule of STEERING) {
      const first = rule.all[0].exec(line);
      if (first && rule.all.every((re) => re.test(line))) yield { at: origin(start + first.index), reason: rule.reason };
    }
    start += line.length + 1;
  }
}

const WORD = /[\p{L}\p{M}]+/gu;
const LATIN = /\p{sc=Latin}/u;
// Cyrillic and Greek letters drawn like Latin ones; Greek mu is not among them, so "μs" stays a unit.
const LOOKALIKE = /[аеорсухѕіјүһӏԁԛԝЅІЈАВЕКМНОРСТУХҮԚԜαικνορυχΑΒΕΖΗΙΚΜΝΟΡΤΥΧ]/u;

const lineOf = (text: string, at: number) => {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < at; i = text.indexOf('\n', i + 1)) line++;
  return line;
};

export function scanText(text: string, limits: Limits): ScanFinding[] {
  const cut = text.length > limits.scanMaxChars ? text.slice(0, limits.scanMaxChars) : text;
  const found = new Map<string, Omit<ScanFinding, 'line'>>();
  const note = (key: string, kind: ScanKind, at: number, reason: string) => {
    const f = found.get(key);
    if (f) f.count++;
    else found.set(key, { kind, count: 1, at, reason });
  };
  for (const h of hidden(cut)) note(h.kind, h.kind, h.at, REASONS[h.kind as keyof typeof REASONS]);
  for (const m of cut.matchAll(WORD)) if (LATIN.test(m[0]) && LOOKALIKE.test(m[0])) note('homoglyph', 'homoglyph', m.index, REASONS.homoglyph);
  if (limits.scanPhrases) for (const s of steering(cut)) note(`steering:${s.reason}`, 'steering', s.at, s.reason);
  const findings = [...found.values()].map((f) => ({ ...f, line: lineOf(cut, f.at) })).sort((a, b) => a.at - b.at);
  if (cut !== text) findings.push({ kind: 'unchecked', count: text.length - cut.length, at: cut.length, line: lineOf(text, cut.length), reason: `Only the first ${cut.length} characters were checked.` });
  return findings;
}
