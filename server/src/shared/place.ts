export function hostOf(url: string): string | null {
  try { return new URL(url).hostname.toLowerCase(); } catch { return null; }
}

// Anything that is not this machine counts as cloud, a box on the LAN included: what is sent leaves the computer.
export function isLocal(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
}

// Where a cloud provider's metadata service answers; a provider there is never legitimate.
export function isMetadataHost(url: string): boolean {
  const host = hostOf(url);
  return !!host && (/^169\.254\./.test(host) || /^\[fe80:/.test(host) || ['[fd00:ec2::254]', 'metadata.google.internal', '100.100.100.200', '0.0.0.0'].includes(host));
}
