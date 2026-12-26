import dotenv from 'dotenv';
import { z } from 'zod';
import path from 'path';

// Load environment variables from backend directory
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

// Environment variable schema
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().default('3000'),
  BASE_URL: z.string().url().default('http://localhost:3000'),
  FRONTEND_URL: z.string().url().optional(),
  DATABASE_URL: z.string(),
  JWT_SECRET: z.string().min(32).refine(
    val => {
      const placeholders = new Set([
        'change-this-to-a-random-secret-key',
        'GENERATE_WITH_OPENSSL_RAND_HEX_32',
      ]);
      return process.env.NODE_ENV !== 'production' || !placeholders.has(val);
    },
    { message: 'JWT_SECRET must not use a placeholder value in production' }
  ),
  INSTANCE_NAME: z.string().default('ourss Instance'),
  INSTANCE_DESCRIPTION: z.string().optional(),
  INSTANCE_CONTACT_EMAIL: z.preprocess(value => value === '' ? undefined : value, z.string().email().optional()),
  INSTANCE_SUPPORT_URL: z.preprocess(value => value === '' ? undefined : value, z.string().url().startsWith('https://').optional()),
  INSTANCE_PRIVACY_URL: z.preprocess(value => value === '' ? undefined : value, z.string().url().startsWith('https://').optional()),
  INSTANCE_RULES_URL: z.preprocess(value => value === '' ? undefined : value, z.string().url().startsWith('https://').optional()),
  CONTENT_FILTER_TERMS: z.string().default(''),

  // Read-only demo community with invented members; see services/demo.ts. Never for a real community.
  DEMO_MODE: z.string().transform(val => val === 'true').prefault('false'),
  ALLOW_REGISTRATION: z.string().transform(val => val === 'true').prefault('true'),
  MAX_USERS: z.string().transform(val => parseInt(val, 10)).prefault('0'),
  FEED_POLL_INTERVAL_MINUTES: z.string().transform(val => parseInt(val, 10)).prefault('30'),
  CONCURRENT_FEED_FETCHES: z.string().transform(val => parseInt(val, 10)).prefault('5'),
  CORS_ORIGIN: z.string().optional(),
  TRUST_PROXY: z.string().default('loopback').transform((value): boolean | number | string => {
    if (value === 'false') return false;
    if (value === 'true') return true;
    if (/^\d+$/.test(value)) return parseInt(value, 10);
    return value;
  }),
  // LLM (OpenAI chat completions). Digests need OPENAI_API_KEY; a warning is logged at startup if missing.
  OPENAI_API_KEY: z.string().optional(),
  LLM_DIGEST_MODEL: z.string().default('gpt-4.1'),
  LLM_RECAP_MODEL: z.string().default('gpt-4.1-mini'),
  // Feature flags: comma list. Optional extras: collab, announcements, mastodon, push.
  FEATURES: z.string().default('digests,social,export').transform(val =>
    new Set(val.split(',').map(f => f.trim().toLowerCase()).filter(Boolean))
  ),
  DIGEST_SCHEDULE: z.string().default('0 6 * * 0'), // Sunday at 6 AM
  DIGEST_ENABLED: z.string().transform(val => val === 'true').prefault('false'),
  // Analytics
  UMAMI_APP_SECRET: z.string().optional(),
  UMAMI_WEBSITE_ID: z.string().optional(),
  UMAMI_API_URL: z.string().optional(),
  UMAMI_SCRIPT_URL: z.string().optional(),
  // Email
  RESEND_API_KEY: z.string().optional(),
  POSTMARK_SERVER_TOKEN: z.string().optional(),
  DEFAULT_FROM_EMAIL: z.string().email().optional(),
  DEFAULT_FROM_NAME: z.string().optional(),
});

// Parse and validate environment variables
const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
