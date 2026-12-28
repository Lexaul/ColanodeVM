import { z } from 'zod/v4';

import { resolveConfigReference } from './utils';

const readEnv = (
  env: NodeJS.ProcessEnv,
  key: string
): string | undefined => {
  const value = env[key];
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const resolveRawString = (
  val: string,
  ctx: z.core.$RefinementCtx<unknown>
): string => {
  return resolveConfigReference(val, ctx as z.core.$RefinementCtx<string>);
};

const booleanWithEnv = (env: NodeJS.ProcessEnv, envKey: string) =>
  z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((val, ctx): boolean => {
      if (typeof val === 'boolean') {
        return val;
      }

      const raw =
        val !== undefined ? resolveRawString(val, ctx) : readEnv(env, envKey);
      if (raw === z.NEVER) {
        return z.NEVER;
      }

      if (raw === undefined) {
        return false;
      }

      const normalized = raw.trim().toLowerCase();
      if (normalized === '' || normalized === 'false' || normalized === '0') {
        return false;
      }
      if (normalized === 'true' || normalized === '1') {
        return true;
      }

      ctx.addIssue({
        code: 'invalid_value',
        message: `Invalid boolean value "${raw}" for ${envKey}. Expected true/false or 1/0.`,
        values: ['true', 'false', '1', '0'],
      });
      return z.NEVER;
    });

const stringWithEnv = (
  env: NodeJS.ProcessEnv,
  envKey: string,
  defaultValue: string,
  options?: { treatBlankAsDefault?: boolean }
) =>
  z
    .string()
    .optional()
    .transform((val, ctx): string => {
      const raw =
        val !== undefined ? resolveRawString(val, ctx) : readEnv(env, envKey);
      if (raw === z.NEVER) {
        return z.NEVER;
      }

      if (raw === undefined) {
        return defaultValue;
      }

      const trimmed = raw.trim();
      if (options?.treatBlankAsDefault && trimmed.length === 0) {
        return defaultValue;
      }

      return trimmed;
    });

const intWithEnv = (
  env: NodeJS.ProcessEnv,
  envKey: string,
  defaultValue: number,
  min: number,
  max: number
) =>
  z
    .union([z.number(), z.string()])
    .optional()
    .transform((val, ctx): number => {
      let num: number;
      if (typeof val === 'number') {
        num = val;
      } else {
        const raw =
          val !== undefined ? resolveRawString(val, ctx) : readEnv(env, envKey);
        if (raw === z.NEVER) {
          return z.NEVER;
        }

        if (raw === undefined) {
          return defaultValue;
        }

        const trimmed = raw.trim();
        if (trimmed.length === 0) {
          return defaultValue;
        }

        num = Number(trimmed);
      }

      if (!Number.isInteger(num) || num < min || num > max) {
        ctx.addIssue({
          code: 'invalid_value',
          message: `${envKey} must be an integer between ${min} and ${max}.`,
          values: [num],
        });
        return z.NEVER;
      }

      return num;
    });

export const createLocalAiConfigSchema = (
  env: NodeJS.ProcessEnv = process.env
) =>
  z
    .object({
      enabled: booleanWithEnv(env, 'LOCAL_AI_ENABLED'),
      baseUrl: stringWithEnv(env, 'LOCAL_AI_BASE_URL', ''),
      model: stringWithEnv(env, 'LOCAL_AI_MODEL', ''),
      apiKey: stringWithEnv(env, 'LOCAL_AI_API_KEY', ''),
      healthPath: stringWithEnv(env, 'LOCAL_AI_HEALTH_PATH', '/health', {
        treatBlankAsDefault: true,
      }),
      concurrency: intWithEnv(env, 'LOCAL_AI_CONCURRENCY', 1, 1, 32),
      timeoutMs: intWithEnv(env, 'LOCAL_AI_TIMEOUT_MS', 90000, 1000, 600000),
      maxContextChars: intWithEnv(
        env,
        'LOCAL_AI_MAX_CONTEXT_CHARS',
        12000,
        500,
        200000
      ),
      maxQueueSize: intWithEnv(env, 'LOCAL_AI_MAX_QUEUE_SIZE', 10, 1, 200),
      maxJobsPerUser: intWithEnv(env, 'LOCAL_AI_MAX_JOBS_PER_USER', 2, 1, 50),
      maxTokens: intWithEnv(env, 'LOCAL_AI_MAX_TOKENS', 1536, 64, 16384),
      maxSources: intWithEnv(env, 'LOCAL_AI_MAX_SOURCES', 5, 1, 20),
      maxImages: intWithEnv(env, 'LOCAL_AI_MAX_IMAGES', 3, 0, 10),
      imageMaxEdge: intWithEnv(env, 'LOCAL_AI_IMAGE_MAX_EDGE', 1024, 256, 2048),
      imageQuality: intWithEnv(env, 'LOCAL_AI_IMAGE_QUALITY', 80, 40, 95),
    })
    .prefault({});

export const localAiConfigSchema = createLocalAiConfigSchema();

export type LocalAiConfig = z.infer<typeof localAiConfigSchema>;

export const parseLocalAiConfig = (
  input?: unknown,
  env: NodeJS.ProcessEnv = process.env
): LocalAiConfig => {
  return createLocalAiConfigSchema(env).parse(input);
};

export const isLocalAiConfigured = (cfg: LocalAiConfig): boolean => {
  if (!cfg.enabled) {
    return false;
  }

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
