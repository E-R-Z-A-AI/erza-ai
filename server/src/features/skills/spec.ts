const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const COMPATIBILITY_MAX = 500;

// Agent Skills spec (agentskills.io). Departures are reported to the person, never enforced.
export function specWarnings(fields: Record<string, string>, folder: string): string[] {
  const warnings: string[] = [];
  const name = fields.name?.trim() ?? '';
  if (!name) warnings.push('The name is missing; the spec requires one.');
  else {
    if (name.length > NAME_MAX) warnings.push(`The name is ${name.length} characters; the spec allows at most ${NAME_MAX}.`);
    if (/[^a-z0-9-]/.test(name)) warnings.push('The name must use only lowercase letters, digits and hyphens.');
    if (name.startsWith('-') || name.endsWith('-')) warnings.push('The name must not start or end with a hyphen.');
    if (name.includes('--')) warnings.push('The name must not contain consecutive hyphens.');
    if (name !== folder) warnings.push(`The name must match its folder, "${folder}".`);
  }
  const description = fields.description?.trim() ?? '';
  if (!description) warnings.push('The description is missing; the spec requires one.');
  else if (description.length > DESCRIPTION_MAX) warnings.push(`The description is ${description.length} characters; the spec allows at most ${DESCRIPTION_MAX}.`);
  const compatibility = fields.compatibility ?? '';
  if (compatibility.length > COMPATIBILITY_MAX) warnings.push(`The compatibility note is ${compatibility.length} characters; the spec allows at most ${COMPATIBILITY_MAX}.`);
  return warnings;
}
