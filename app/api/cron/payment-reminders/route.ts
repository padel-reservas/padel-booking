// Recordatorio automático de pago: al día siguiente del turno, a quien no pagó y tiene avisos activados.
// Lo llama Vercel Cron una vez por día (ver vercel.json). Es seguro llamarlo varias veces:
// cada jugador/turno se "reclama" una sola vez y no se le avisa a quien ya recibió un recordatorio.
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { foldName, formatWhenEs, joinNamesEs, notifyAdmins, notifyPlayers } from '../../../lib/push';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// Fecha de hoy +/- días en Nueva York, como YYYY-MM-DD
function nyDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // Turnos de ayer (y hasta 3 días atrás, por si algún día no corrió): nunca turnos viejos
  const from = nyDate(-3);
  const to = nyDate(-1);

  const { data: rows, error } = await supabase
    .from('players')
    .select('id, name, reminder_count, slots!inner(date, time, amount)')
    .eq('paid', false)
    .is('last_reminder_at', null)
    .gte('slots.date', from)
    .lte('slots.date', to);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!rows || rows.length === 0) return NextResponse.json({ ok: true, reminded: [], noPush: [] });

  // Quien ya reportó un pago (pendiente de validar) no es "unpaid": no se le recuerda
  const ids = rows.map((r) => r.id);
  const { data: reportedRows, error: repError } = await supabase
    .from('payment_allocations')
    .select('player_id, payments!inner(status)')
    .in('player_id', ids)
    .eq('payments.status', 'reported');
  if (repError) return NextResponse.json({ error: repError.message }, { status: 500 });
  const reported = new Set((reportedRows || []).map((r) => r.player_id));

  const { data: subs, error: subError } = await supabase
    .from('push_subscriptions')
    .select('player_name')
    .not('player_name', 'is', null);
  if (subError) return NextResponse.json({ error: subError.message }, { status: 500 });
  const subscribed = new Set((subs || []).map((s) => foldName(s.player_name)));

  const reminded: string[] = [];
  const noPush: string[] = [];

  for (const r of rows) {
    if (reported.has(r.id)) continue;
    const slot: any = Array.isArray(r.slots) ? r.slots[0] : r.slots;
    if (!slot) continue;
    const label = `${r.name} (${slot.date.slice(8)}/${slot.date.slice(5, 7)})`;

    if (!subscribed.has(foldName(r.name))) {
      noPush.push(label);
      continue;
    }

    // Reclamo atómico: solo uno gana aunque corran dos deploys a la vez
    const prevCount = r.reminder_count || 0;
    const { data: claimed } = await supabase
      .from('players')
      .update({
        reminder_count: prevCount + 1,
        last_reminder_at: new Date().toISOString(),
        last_reminder_channel: 'push',
      })
      .eq('id', r.id)
      .is('last_reminder_at', null)
      .select('id');
    if (!claimed || claimed.length === 0) continue;

    const when = formatWhenEs(slot.date, String(slot.time));
    const amount = slot.amount != null ? ` Son $${slot.amount}.` : '';
    const { sent } = await notifyPlayers(supabase, [r.name], () => ({
      title: '💸 Pago pendiente',
      body: `Turno del ${when}.${amount} Mandalo por Venmo o Zelle y reportalo en la app.`,
      url: '/?tab=turnos',
      tag: `pay-reminder-${r.id}`,
    }));

    if (sent > 0) {
      reminded.push(label);
    } else {
      // No llegó a ningún teléfono: devolvemos el reclamo para que el admin lo vea como pendiente
      await supabase
        .from('players')
        .update({ reminder_count: prevCount, last_reminder_at: null, last_reminder_channel: null })
        .eq('id', r.id)
        .eq('last_reminder_channel', 'push');
      noPush.push(label);
    }
  }

  // Resumen al admin: a quién se avisó y a quién hay que mandarle WhatsApp
  if (reminded.length > 0 || noPush.length > 0) {
    const parts: string[] = [];
    if (reminded.length > 0) parts.push(`Avisados: ${joinNamesEs(reminded)}.`);
    if (noPush.length > 0) parts.push(`Sin avisos activados (mandales WhatsApp): ${joinNamesEs(noPush)}.`);
    await notifyAdmins(supabase, {
      title: '💸 Pagos pendientes de ayer',
      body: parts.join(' '),
      url: '/?admin=1&tab=turnos',
      tag: 'pay-reminders-summary',
    });
  }

  return NextResponse.json({ ok: true, reminded, noPush });
}
