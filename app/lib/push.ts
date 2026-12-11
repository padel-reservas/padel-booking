// Notificaciones push (solo servidor). Las claves VAPID viven en la tabla app_secrets,
// que solo puede leer el servidor (RLS sin políticas).
import webpush from 'web-push';
import type { SupabaseClient } from '@supabase/supabase-js';

type PushPayload = { title: string; body: string; url: string; tag?: string };

type SubRow = {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  player_name: string | null;
  is_admin: boolean;
  notify_new_proposals: boolean;
};

let vapidCache: { publicKey: string; privateKey: string } | null = null;

export async function getVapidKeys(supabase: SupabaseClient) {
  if (vapidCache) return vapidCache;
  const { data, error } = await supabase
    .from('app_secrets')
    .select('key, value')
    .in('key', ['vapid_public_key', 'vapid_private_key']);
  if (error) throw new Error(`No se pudieron leer las claves de avisos: ${error.message}`);
  const publicKey = data?.find((r) => r.key === 'vapid_public_key')?.value;
  const privateKey = data?.find((r) => r.key === 'vapid_private_key')?.value;
  if (!publicKey || !privateKey) throw new Error('Faltan las claves de avisos.');
  vapidCache = { publicKey, privateKey };
  return vapidCache;
}

export function foldName(v: unknown) {
  return String(v || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

// "2026-12-11", "19:00" -> "Jueves 11/12 · 19:00"
export function formatWhenEs(date: string, time: string) {
  const [y, m, d] = date.split('-').map(Number);
  const days = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const weekday = days[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday} ${d}/${m} · ${time.slice(0, 5)}`;
}

export function joinNamesEs(names: string[]) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

async function sendTo(supabase: SupabaseClient, rows: SubRow[], makePayload: (row: SubRow) => PushPayload) {
  if (rows.length === 0) return { sent: 0 };
  const { publicKey, privateKey } = await getVapidKeys(supabase);
  webpush.setVapidDetails('mailto:avisos@greenwichpadel.app', publicKey, privateKey);

  let sent = 0;
  const gone: number[] = [];
  const ok: number[] = [];

  await Promise.allSettled(
    rows.map(async (row) => {
      try {
        await webpush.sendNotification(
          { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          JSON.stringify(makePayload(row)),
          { TTL: 60 * 60 * 12, timeout: 6000, urgency: 'high' }
        );
        sent += 1;
        ok.push(row.id);
      } catch (err: any) {
        // 404/410: el teléfono ya no acepta avisos (desinstaló la app o quitó el permiso)
        if (err?.statusCode === 404 || err?.statusCode === 410) gone.push(row.id);
        else console.error('push error', row.id, err?.statusCode, err?.body || err?.message);
      }
    })
  );

  if (gone.length > 0) await supabase.from('push_subscriptions').delete().in('id', gone);
  if (ok.length > 0) {
    await supabase.from('push_subscriptions').update({ last_sent_at: new Date().toISOString() }).in('id', ok);
  }
  return { sent };
}

async function allSubscriptions(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, player_name, is_admin, notify_new_proposals');
  if (error) throw new Error(error.message);
  return (data || []) as SubRow[];
}

// Nunca hacemos fallar la acción principal por un aviso que no salió
export async function notifyAdmins(supabase: SupabaseClient, payload: PushPayload) {
  try {
    const rows = (await allSubscriptions(supabase)).filter((r) => r.is_admin);
    return await sendTo(supabase, rows, () => payload);
  } catch (err) {
    console.error('notifyAdmins', err);
    return { sent: 0 };
  }
}

export async function notifyPlayers(
  supabase: SupabaseClient,
  names: string[],
  makePayload: (playerName: string) => PushPayload
) {
  try {
    const wanted = new Set(names.map(foldName).filter(Boolean));
    const rows = (await allSubscriptions(supabase)).filter(
      (r) => r.player_name && wanted.has(foldName(r.player_name))
    );
    return await sendTo(supabase, rows, (row) => makePayload(row.player_name || ''));
  } catch (err) {
    console.error('notifyPlayers', err);
    return { sent: 0 };
  }
}

// Avisos a jugadores en general (no a una lista fija): excluye a quienes ya están en el turno.
// onlyOptIn=true: solo a quien activó "avisarme de nuevas propuestas".
export async function notifyPlayersExcept(
  supabase: SupabaseClient,
  exclude: string[],
  opts: { onlyOptIn: boolean },
  payload: PushPayload
) {
  try {
    const skip = new Set(exclude.map(foldName));
    const rows = (await allSubscriptions(supabase)).filter(
      (r) =>
        r.player_name &&
        !skip.has(foldName(r.player_name)) &&
        (!opts.onlyOptIn || r.notify_new_proposals)
    );
    return await sendTo(supabase, rows, () => payload);
  } catch (err) {
    console.error('notifyPlayersExcept', err);
    return { sent: 0 };
  }
}

export async function notifyEndpoint(supabase: SupabaseClient, endpoint: string, payload: PushPayload) {
  const rows = (await allSubscriptions(supabase)).filter((r) => r.endpoint === endpoint);
  return await sendTo(supabase, rows, () => payload);
}
