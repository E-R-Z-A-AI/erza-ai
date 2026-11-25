import type { ComponentType } from 'react';
import { AgentSettings } from './agent/AgentSettings.tsx';
import type { FormProps } from './forms.ts';
import { GuardStepForm } from './guards/GuardStepForm.tsx';

// Step types whose settings are a form of their own, not one control per schema field.
export const CUSTOM_FORMS: Record<string, ComponentType<FormProps>> = {
  'agent.loop': AgentSettings,
  'flow.guard': GuardStepForm,
};
