import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { resolvePersistenceMode, type PersistenceResolution } from '../domain/pilotPolicy.ts';

function readServerSupabaseEnv() {
  const supabaseUrl =
    (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? '').trim();
  const supabaseAnonKey =
    (process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
  return { supabaseUrl, supabaseAnonKey };
}

export function getServerPersistenceResolution(): PersistenceResolution {
  const { supabaseUrl, supabaseAnonKey } = readServerSupabaseEnv();
  return resolvePersistenceMode({
    isProduction: process.env.NODE_ENV === 'production',
    supabaseUrl,
    supabaseAnonKey,
  });
}

/**
 * Crea un cliente Supabase acotado al JWT del usuario autenticado.
 * Respeta estrictamente las políticas RLS en Postgres (no usa service_role).
 */
export function createUserScopedSupabaseClient(accessToken: string): SupabaseClient {
  const { supabaseUrl, supabaseAnonKey } = readServerSupabaseEnv();
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Configuración de Supabase no disponible en el servidor.');
  }

  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}
