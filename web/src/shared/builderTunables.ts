export interface BuilderTunables { agentTurns: number; guardThreshold: number; mapConcurrency: number; untilMax: number }

export const BUILDER_DEFAULTS: BuilderTunables = { agentTurns: 8, guardThreshold: 0.7, mapConcurrency: 3, untilMax: 5 };

let current = BUILDER_DEFAULTS;
export const tunables = (): BuilderTunables => current;
// settings.ts sets the build's values once, so the pure builder code never imports it.
export const setTunables = (t: BuilderTunables): void => { current = t; };
