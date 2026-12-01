import type { SupabaseClient } from '@supabase/supabase-js';

export type RealtimeConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

/**
 * Suscribe el cliente a cambios reales de Postgres vía Supabase Realtime
 * (public.orders, public.order_events y public.rider_locations).
 * Toda lectura posterior sigue filtrada estrictamente por RLS.
 */
export function subscribePilotRealtime(params: {
  supabase: SupabaseClient;
  onSyncNeeded: () => void;
  onStatusChange?: (status: RealtimeConnectionStatus) => void;
}): () => void {
  const { supabase, onSyncNeeded, onStatusChange } = params;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const scheduleSync = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onSyncNeeded();
    }, 250);
  };

  onStatusChange?.('connecting');

  const channel = supabase
    .channel('delivery-plus-pilot-ops')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'orders' },
      () => scheduleSync()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'order_events' },
      () => scheduleSync()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'rider_locations' },
      () => scheduleSync()
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        onStatusChange?.('connected');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onStatusChange?.('error');
      } else if (status === 'CLOSED') {
        onStatusChange?.('disconnected');
      }
    });

  return () => {
    if (timer) clearTimeout(timer);
    void supabase.removeChannel(channel);
  };
}
