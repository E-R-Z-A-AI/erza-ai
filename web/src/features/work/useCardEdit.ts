import { useState } from 'react';
import type { BoardCard, BoardCardPatch } from '../../../../contracts/board.ts';
import { boardApi } from './boardApi.ts';

// A field of the open card, saved with the version it was read at; a clash with another edit reloads the card and says so.
export function useCardEdit(projectId: string, card: BoardCard, reload: () => Promise<unknown>, changed: () => Promise<unknown>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (patch: Omit<BoardCardPatch, 'version'>): Promise<void> => {
    setBusy(true); setError(null);
    try { await boardApi.patch(projectId, card.id, { ...patch, version: card.version }); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
    await Promise.all([reload(), changed()]);
  };
  return { save, error, busy, clearError: () => setError(null) };
}

export type CardEdit = ReturnType<typeof useCardEdit>;
