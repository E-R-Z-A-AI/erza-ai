import { createContext, useContext } from 'react';

// The expression field a person last worked in: values clicked in the Input column are written there.
export interface InsertTarget { register: (insert: ((text: string) => void) | null) => void; insert: (text: string) => void; armed: boolean }

export const Inserting = createContext<InsertTarget>({ register: () => undefined, insert: () => undefined, armed: false });
export const useInsertTarget = (): InsertTarget => useContext(Inserting);
