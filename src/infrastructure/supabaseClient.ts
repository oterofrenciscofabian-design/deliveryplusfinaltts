import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { resolvePersistenceMode, type PersistenceResolution } from '../domain/pilotPolicy';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

export function getClientPersistenceResolution(): PersistenceResolution {
  return resolvePersistenceMode({
    isProduction: Boolean(import.meta.env.PROD),
    supabaseUrl,
    supabaseAnonKey,
  });
}

let cachedClient: SupabaseClient | null = null;

export function getBrowserSupabaseClient(): SupabaseClient | null {
  const resolution = getClientPersistenceResolution();
  if (resolution.mode !== 'supabase') {
    return null;
  }
  if (!cachedClient) {
    cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return cachedClient;
}
