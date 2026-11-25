export interface SampleConfig {
  sampleFolder: string;
  sampleName: string;
}

export function sampleConfig(env: NodeJS.ProcessEnv): SampleConfig {
  return {
    sampleFolder: env.ACC_SAMPLE_FOLDER || 'Sample-cafe-orders',
    sampleName: env.ACC_SAMPLE_NAME || 'Sample: cafe orders',
  };
}
