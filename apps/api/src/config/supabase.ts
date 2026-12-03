import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';

/** Cliente administrativo (service_role). Nunca sai do servidor. */
export const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Cliente no papel do usuário autenticado (RLS). Usa anon/publishable + Bearer do access token. */
export const dbAsUser = (accessToken: string): SupabaseClient =>
  createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
