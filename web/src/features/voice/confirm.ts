const YES = new Set(['yes', 'yeah', 'yep', 'yup', 'ok', 'okay', 'sure', 'confirm', 'correct', 'اه', 'نعم', 'ايوه', 'ايوا', 'اي', 'تمام', 'اكيد', 'موافق', 'طيب']);
const NO = new Set(['no', 'nope', 'cancel', 'reject', 'لا', 'الغاء', 'الغي', 'ارفض']);
const FILLER = new Set(['please', 'do', 'it', 'go', 'ahead', 'thanks', 'thank', 'you', 'ممكن', 'لو', 'سمحت']);

export const words = (text: string): string[] =>
  text.toLowerCase()
    .replace(/[ً-ٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/).filter(Boolean);

function only(text: string, accepted: Set<string>): boolean {
  const w = words(text);
  return w.length > 0 && w.length <= 4 && w.some((x) => accepted.has(x)) && w.every((x) => accepted.has(x) || FILLER.has(x));
}

export const isYes = (text: string): boolean => only(text, YES);
export const isNo = (text: string): boolean => only(text, NO);
