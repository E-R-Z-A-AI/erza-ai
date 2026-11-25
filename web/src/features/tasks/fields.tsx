import type { ReactNode } from 'react';
import { TEXTAREA } from '../../shared/ui.tsx';

export const FIELD = `${TEXTAREA} min-h-9`;

export const lines = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1"><span className="text-meta font-semibold text-muted">{label}</span>{children}</label>;
}
