export interface ExitCase { name: string; description: string }

const MARKER = /^EXIT:\s*(\S+)\s*$/;

export function exitPrompt(cases: ExitCase[]): string {
  return [
    'When you are done, end your answer with one last line that names the way the work goes next, exactly:',
    'EXIT: <name>',
    'Choose one name:',
    ...cases.map((c) => `- ${c.name}: ${c.description}`),
  ].join('\n');
}

// Only the last non-empty line counts and the name must match exactly; anything else is default.
export function parseExit(text: string, names: string[]): { exit: string; text: string } {
  const lines = text.split(/\r?\n/);
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last--;
  const name = last >= 0 ? MARKER.exec(lines[last].trim())?.[1] : undefined;
  if (name === undefined) return { exit: 'default', text };
  return { exit: names.includes(name) ? name : 'default', text: lines.slice(0, last).join('\n').trimEnd() };
}
