import { z } from 'zod';

const emptyToUndef = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().optional());

const schema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default(process.env.VERCEL ? 'production' : 'development'),
  PORT: z.coerce.number().default(4000),
  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  /** Chave pública (anon/publishable) para validar sessão e leituras no papel do usuário. */
  SUPABASE_ANON_KEY: z.string().min(20).optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  WEBHOOK_SECRET: z.string().min(24, 'WEBHOOK_SECRET deve ter ao menos 24 caracteres'),
  CRON_SECRET: z.string().min(24).optional(),
  ENABLE_SCHEDULER: z.preprocess(
    (v) => String(v ?? (process.env.VERCEL ? 'false' : 'true')).trim().toLowerCase(),
    z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1'),
  ),
  APP_URL: z.url().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  WHATSAPP_BUSINESS_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  GOOGLE_CALENDAR_CLIENT_ID: emptyToUndef,
  GOOGLE_CALENDAR_CLIENT_SECRET: emptyToUndef,
  GOOGLE_CALENDAR_REDIRECT_URI: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.url().optional(),
  ),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const fields = z.flattenError(parsed.error).fieldErrors;
  console.error('Variáveis de ambiente inválidas:', fields);
  throw new Error(`Variáveis de ambiente inválidas: ${Object.keys(fields).join(', ')}`);
}

export const env = parsed.data;

export const googleCalendarConfigured = () => Boolean(env.GOOGLE_CALENDAR_CLIENT_ID && env.GOOGLE_CALENDAR_CLIENT_SECRET);

export const googleCalendarRedirectUri = () =>
  env.GOOGLE_CALENDAR_REDIRECT_URI ?? `${env.APP_URL.replace(/\/$/, '')}/api/v1/integrations/google/callback`;

const vercelHosts = [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]
  .filter((host): host is string => !!host)
  .map((host) => (host.startsWith('http') ? host : `https://${host}`));

export const corsOrigins = [...new Set([...env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean), ...vercelHosts])];
