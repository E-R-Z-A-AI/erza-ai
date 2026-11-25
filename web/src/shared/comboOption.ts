import type { ReactNode } from 'react';

// group: heading over consecutive options. row: the shorter text shown inside its group. also: other stored values that select this option.
// older: listed only when searched for, or when chosen. detail: why a disabled option cannot be picked. parent: muted text after the label.
export interface ComboOption { value: string; label: string; mark?: ReactNode; group?: string; row?: string; also?: string[]; older?: boolean; disabled?: boolean; detail?: string; parent?: string; title?: string }
