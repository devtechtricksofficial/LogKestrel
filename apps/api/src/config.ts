import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');

const Env = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().default(4000),
  MONGO_URL: z.string().default('mongodb://127.0.0.1:27017/logkestrel'),
  POSTGRES_URL: z.string().default('postgres://logkestrel:logkestrel@127.0.0.1:5432/logkestrel'),
  /** Set to "true" when served over HTTPS so the session cookie is never sent in clear text. */
  COOKIE_SECURE: flag.default(false),
  /** Set to "true" only behind a proxy that overwrites X-Forwarded-For. */
  TRUST_PROXY: flag.default(false),
  LOG_RETENTION_DAYS: z.coerce.number().int().min(1).default(7),
  METRIC_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  ALERT_INTERVAL_SECONDS: z.coerce.number().min(1).default(10),
  /** Optional Slack-compatible webhook notified when incidents open and resolve. */
  ALERT_WEBHOOK_URL: z.union([z.url(), z.literal('')]).optional(),
  /** Generates traffic for five fictional services. */
  DEMO_MODE: flag.default(false),
  /** Enables "Explain this error". Each new explanation is a paid request to Claude. */
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_DAILY_LIMIT: z.coerce.number().int().min(0).default(50),
  ADMIN_EMAIL: z.union([z.email(), z.literal('')]).optional(),
  ADMIN_PASSWORD: z.union([z.string().min(10), z.literal('')]).optional(),
});
export type Config = z.infer<typeof Env>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = Env.safeParse(env);
  if (!result.success) throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  return result.data;
}

export const DEMO_ACCOUNT = { email: 'admin@logkestrel.dev', password: 'logkestrel-demo' };
