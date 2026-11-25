export interface TouchableStream { id: string; paths: string[] }

function globToRegExp(pattern: string): RegExp {
  const body = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replaceAll('\0', '.*').replace(/\?/g, '[^/]');
  return new RegExp(`^${body}$`, 'i');
}

export function touchedStreams(streams: TouchableStream[], written: string[]): string[] {
  const outside = written.filter((w) => !w.startsWith('.agents/handoff/'));
  return streams.filter((s) => {
    const matchers = s.paths.map((p) => globToRegExp(p.replace(/\/$/, '/**')));
    return outside.some((w) => matchers.some((m) => m.test(w)));
  }).map((s) => s.id);
}
