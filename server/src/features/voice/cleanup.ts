// Whisper's non-speech markers and the sign-offs it invents over silence.
const MARKERS = /\[(?:BLANK_AUDIO|MUSIC|Music|موسيقى|SILENCE)\]|\((?:music|موسيقى|silence|applause|تصفيق)\)|♪+/gi;
// A line that is only a non-speech word, bracketed or not, is what Whisper writes over silence or noise.
const INVENTED = /^(?:شكرا لكم|شكرا على المشاهدة|شكرا لمشاهدتكم|اشتركوا في القناة|ترجمة نانسي قنقر|thanks for watching|thank you for watching|subtitles by.*|موسيقى|موسيقي|تصفيق|music|applause|silence)[.!؟?\s]*$/i;

export function cleanTranscript(text: string): string {
  const kept = text.replace(MARKERS, ' ').split(/\s*\n\s*/).filter((line) => !INVENTED.test(line.trim()));
  return kept.join(' ')
    .replace(/(\S+)(?:\s+\1){3,}/gu, '$1')
    .replace(/\s+([,.!?؟،])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
