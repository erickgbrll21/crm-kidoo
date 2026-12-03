import { AsyncLocalStorage } from 'node:async_hooks';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';

type AuthStore = { token: string; client: SupabaseClient };

export const authStore = new AsyncLocalStorage<AuthStore>();

const authOpts = { persistSession: false, autoRefreshToken: false } as const;

/** Cliente administrativo (service_role). Usar para Auth Admin, RPCs e jobs. */
export const adminDb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: authOpts,
});

const anonKey = env.SUPABASE_ANON_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY;

/** Cliente no papel do usuário autenticado (RLS). */
export const dbAsUser = (accessToken: string): SupabaseClient =>
  createClient(env.SUPABASE_URL, anonKey, {
    auth: authOpts,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });

/**
 * Em requests autenticados, usa o JWT do usuário (leituras via RLS).
 * Fora de request (cron/webhook) ou sem store, cai no service_role.
 */
export const db: SupabaseClient = new Proxy(adminDb, {
  get(target, prop, receiver) {
    const client = authStore.getStore()?.client ?? target;
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
