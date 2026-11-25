import { redactSecrets } from './redact.ts';

export const LABELS = ['secret', 'personal', 'private-file', 'external'] as const;
export type Label = (typeof LABELS)[number];

const EMAIL = /\b[\w.+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+\b/i;
const PHONE = /(?<![\w.])\+\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}(?!\w)/;

// shortcut: loose personal patterns (email, +country phone); a name or an address is not seen. Tighten after measuring.
export function textLabels(text: string): Label[] {
  const found: Label[] = [];
  if (redactSecrets(text).redacted > 0) found.push('secret');
  if (EMAIL.test(text) || PHONE.test(text)) found.push('personal');
  return found;
}

export const maskPersonal = (text: string): string => text.replace(new RegExp(EMAIL.source, 'gi'), '•••').replace(new RegExp(PHONE.source, 'g'), '•••');
