export interface EnvAIConfig {
  apiKey: string;
  baseUrl: string;
  modelName: string;
}

export interface EnvUnsplashConfig {
  accessKey: string;
  baseUrl: string;
}

function readEnv(name: string): string {
  return (process.env[name] || '').trim();
}

export function getEnvAIConfig(): EnvAIConfig | null {
  const apiKey = readEnv('AI_API_KEY');
  const baseUrl = readEnv('AI_BASE_URL');
  const modelName = readEnv('AI_MODEL_NAME');
  if (!apiKey || !baseUrl || !modelName) return null;
  return { apiKey, baseUrl, modelName };
}

export function hasEnvAIConfig(): boolean {
  return getEnvAIConfig() !== null;
}

export function getEnvUnsplashConfig(): EnvUnsplashConfig | null {
  const accessKey = readEnv('UNSPLASH_ACCESS_KEY');
  if (!accessKey) return null;
  return {
    accessKey,
    baseUrl: readEnv('UNSPLASH_BASE_URL') || 'https://api.unsplash.com',
  };
}

export function hasEnvUnsplashConfig(): boolean {
  return getEnvUnsplashConfig() !== null;
}
