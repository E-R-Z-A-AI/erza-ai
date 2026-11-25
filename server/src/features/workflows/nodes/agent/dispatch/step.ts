import type { StepExecutor } from '../../../engine/steps.ts';
import { step as persona } from '../persona/step.ts';

// The persona step's executor: with members in its config it hands the team to the binding, which starts the lead.
export const step: StepExecutor = persona;
