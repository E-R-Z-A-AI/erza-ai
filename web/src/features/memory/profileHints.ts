export interface ProfileHint { id: 'role' | 'style' | 'rules'; label: string; ask: string; known: boolean }

// shortcut: heading and keyword checks in English and Arabic, not understanding; a profile that says it another way reads as missing.
const CHECKS: Omit<ProfileHint, 'known'>[] = [
  { id: 'role', label: 'Who you are', ask: 'Your role and what you work on.' },
  { id: 'style', label: 'How you communicate', ask: 'Direct or diplomatic, short or thorough, which language.' },
  { id: 'rules', label: 'Rules an agent must keep', ask: 'What an agent must never do, or always check first.' },
];
const PATTERNS: Record<ProfileHint['id'], RegExp> = {
  role: /^#+\s*(?:about|who|role|work|background)|\b(?:i am|i'm|i work|my role|my job|i run|i build|i lead|i own|i manage)\b|أنا |بشتغل|أعمل|شغلي|وظيفتي/im,
  style: /^#+\s*(?:communicat|style|tone|language)|\b(?:direct|concise|brief|short answers?|thorough|detailed|formal|casual|in arabic|in english|language)\b|أسلوب|باختصار|بالعربي|بالإنجليزي|لغة/im,
  rules: /^#+\s*(?:rules?|never|boundar|don'?t)|\b(?:never|always|must not|do not|don't|without asking|ask before)\b|أبد[اًا]|ممنوع|دائم[اًا]|لا ت/im,
};

export const profileHints = (identity: string): ProfileHint[] => CHECKS.map((c) => ({ ...c, known: PATTERNS[c.id].test(identity) }));
