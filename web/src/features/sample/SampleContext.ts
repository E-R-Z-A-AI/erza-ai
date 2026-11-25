import { createContext, useContext } from 'react';

export const SampleProject = createContext(false);
export const useSampleProject = (): boolean => useContext(SampleProject);
