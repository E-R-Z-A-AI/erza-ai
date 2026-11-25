import type { AuditRow } from '../../../contracts/api.ts';

export type AuditNote = Omit<AuditRow, 'seq' | 'at' | 'prevHash' | 'hash' | 'detail'> & { detail?: string };
// Handed to features by the composition root, so none of them depends on the audit feature.
export type Audit = (note: AuditNote) => void;
