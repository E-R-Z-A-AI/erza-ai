import type { DashboardActivity } from '../../../../../contracts/api.ts';
import type { DrillAsk } from '../DrillList.tsx';

export interface SectionProps {
  a: DashboardActivity;
  // A runtime's name as the bridge's providers give it.
  names: (provider: string) => string;
  onGo: (view: string, projectId?: string | null) => void;
  drill: DrillAsk | null;
  setDrill: (ask: DrillAsk | null) => void;
}
