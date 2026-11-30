import type { ProjectListItem } from '../../../contracts/api.ts';

export const PERSONAL_NAME = 'Personal';

let personalId: string | null = null;

// The personal space is left out of the project list, so the screens that name a record's project learn it here.
export function setPersonalId(id: string | null): void {
  personalId = id;
}

export const personalSpaceId = (): string | null => personalId;

export const isPersonalSpace = (id: string | null | undefined): boolean => Boolean(id) && id === personalId;

export const projectName = (id: string, projects: ProjectListItem[] | null | undefined): string =>
  isPersonalSpace(id) ? PERSONAL_NAME : projects?.find((p) => p.id === id)?.name ?? 'A removed project';
