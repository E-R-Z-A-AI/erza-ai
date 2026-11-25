import { useBoard } from './useBoard.ts';

export function useWorkCards(projectId: string) {
  return useBoard(projectId, {});
}
