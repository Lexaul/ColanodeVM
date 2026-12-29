export interface AiPluginConfig {
  port: number;
  baseUrl: string;
  model: string;
  apiKey: string;
  healthPath: string;
  concurrency: number;
  timeoutMs: number;
  maxContextChars: number;
  maxQueueSize: number;
  maxJobsPerUser: number;
  maxTokens: number;
  maxSources: number;
  maxImages: number;
  imageMaxEdge: number;
  imageQuality: number;
}

const readEnv = (
  env: NodeJS.ProcessEnv,
  primary: string,
  fallback?: string
): string | undefined => {
  const first = env[primary]?.trim();
  if (first && first.length > 0) {
    return first;
  }

  if (fallback) {
    const second = env[fallback]?.trim();
    if (second && second.length > 0) {
      return second;
    }
  }

  return undefined;
};

const readInt = (
  env: NodeJS.ProcessEnv,
  primary: string,
  fallback: string | undefined,
  defaultValue: number,
  min: number,
  max: number
): number => {
  const raw = readEnv(env, primary, fallback);
  if (raw === undefined) {
    return defaultValue;
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(
      `${primary} must be an integer between ${min} and ${max} (got "${raw}").`
    );
  }

  return parsed;
};

export const parseAiPluginConfig = (
  env: NodeJS.ProcessEnv = process.env
): AiPluginConfig => {
  return {
    port: readInt(env, 'PORT', undefined, 8090, 1, 65535),
    baseUrl: readEnv(env, 'AI_BASE_URL', 'LOCAL_AI_BASE_URL') ?? '',
    model: readEnv(env, 'AI_MODEL', 'LOCAL_AI_MODEL') ?? '',
    apiKey: readEnv(env, 'AI_API_KEY', 'LOCAL_AI_API_KEY') ?? '',
    healthPath:
      readEnv(env, 'AI_HEALTH_PATH', 'LOCAL_AI_HEALTH_PATH') ?? '/health',
    concurrency: readInt(env, 'AI_CONCURRENCY', 'LOCAL_AI_CONCURRENCY', 1, 1, 32),
    timeoutMs: readInt(
      env,
      'AI_TIMEOUT_MS',
      'LOCAL_AI_TIMEOUT_MS',
      180000,
      1000,
      600000
    ),
    maxContextChars: readInt(
      env,
      'AI_MAX_CONTEXT_CHARS',
      'LOCAL_AI_MAX_CONTEXT_CHARS',
      12000,
      500,
      200000
    ),
    maxQueueSize: readInt(
      env,
      'AI_MAX_QUEUE_SIZE',
      'LOCAL_AI_MAX_QUEUE_SIZE',
      10,
      1,
      200
    ),
    maxJobsPerUser: readInt(
      env,
      'AI_MAX_JOBS_PER_USER',
      'LOCAL_AI_MAX_JOBS_PER_USER',
      2,
      1,
      50
    ),
    maxTokens: readInt(
      env,
      'AI_MAX_TOKENS',
      'LOCAL_AI_MAX_TOKENS',
      1536,
      64,
      16384
    ),
    maxSources: readInt(env, 'AI_MAX_SOURCES', 'LOCAL_AI_MAX_SOURCES', 5, 1, 20),
    maxImages: readInt(env, 'AI_MAX_IMAGES', 'LOCAL_AI_MAX_IMAGES', 3, 0, 10),
    imageMaxEdge: readInt(
      env,
      'AI_IMAGE_MAX_EDGE',
      'LOCAL_AI_IMAGE_MAX_EDGE',
      768,
      256,
      2048
    ),
    imageQuality: readInt(
      env,
      'AI_IMAGE_QUALITY',
      'LOCAL_AI_IMAGE_QUALITY',
      80,
      40,
      95
    ),
  };
};

export const isAiConfigured = (cfg: AiPluginConfig): boolean => {
  if (cfg.baseUrl.length === 0 || cfg.model.length === 0) {
    return false;
  }

  try {
    const parsed = new URL(cfg.baseUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};
