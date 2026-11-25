export const PROTECTED_PATHS: readonly string[] = [
  'server/src/features/access/**',
  'server/src/features/workflows/permissions/**',
  'server/src/features/workflows/engine/policy-gate.ts',
  'server/src/features/workflows/engine/attempts.ts',
  'server/src/features/workflows/engine/grant-store.ts',
  'server/src/features/workflows/engine/approval-items.ts',
  'server/src/features/executor/**',
  'server/src/features/audit/**',
  'server/src/features/data-guard/**',
  'server/src/features/inbox/**',
  'server/src/features/personas/store.ts',
  'server/src/features/personas/directory.ts',
  'server/src/features/personas/validate.ts',
  'server/src/shared/vault.ts',
  'server/src/shared/untrusted.ts',
  'server/src/shared/scan.ts',
  'server/src/shared/redact.ts',
  'server/src/shared/security.ts',
  'server/src/shared/net-guard/**',
  'contracts/permissions.ts',
  'contracts/access.ts',
];

const pattern = (glob: string): RegExp => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);
const compiled = PROTECTED_PATHS.map(pattern);

export const matchesGlob = (glob: string, file: string): boolean => pattern(glob).test(file.replaceAll('\\', '/'));

// The changed files that sit in a place self-improvement may never edit.
export function touchesProtected(changed: readonly string[]): string[] {
  return changed.filter((f) => compiled.some((re) => re.test(f.replaceAll('\\', '/'))));
}
