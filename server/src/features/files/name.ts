const NAME_CHARS = 255;

// The name is shown, never used as a path: separators, control and bidi characters and trailing dots or spaces go.
export function cleanName(raw: string): string {
  const cleaned = raw
    .replace(/[\\/]/g, '_')
    .replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, '')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, NAME_CHARS)
    .replace(/[. ]+$/, '');
  return cleaned || 'file';
}
