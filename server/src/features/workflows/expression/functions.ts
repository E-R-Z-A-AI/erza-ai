export interface CallBudget { take(steps: number): void; now(): number }
export interface ExpressionFunction {
  name: string;
  arity: { min: number; max: number };
  // Pure: no clock except budget.now(), no network, files or randomness; each call costs budget steps.
  call(args: unknown[], budget: CallBudget): unknown;
}
export interface ExpressionLimits { valueChars: number; listItems: number; regexChars: number; regexStates: number; jsonDepth: number }
export interface FunctionLibrary { get(name: string): ExpressionFunction | undefined; names(): string[]; limits?: ExpressionLimits }
