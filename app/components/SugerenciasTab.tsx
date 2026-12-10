'use client';

import React, { useMemo, useState } from 'react';
import type { Suggestion, SuggestionResponse } from '../lib/padelTypes';

const MAX_PLAYERS = 4;

type ActionResult = { ok: boolean; data: any };

type Props = {
  suggestions: Suggestion[];
  responsesBySuggestionId: Map<number, SuggestionResponse[]>;
  myPlayerName: string;
  playerNames: string[];
  adminUnlocked: boolean;
  notifiedNames?: string[];
  adminAction: (action: any) => Promise<ActionResult>;
  loadData: () => Promise<void>;
};

const card: React.CSSProperties = {
  background: 'white',
  borderRadius: 20,
  padding: 20,
  border: '1px solid #e5e7eb',
};

const input: React.CSSProperties = {
  padding: '10px 12px',
  borderRadius: 12,
  border: '1px solid #d1d5db',
  fontSize: 15,
};

const btnPrimary: React.CSSProperties = {
  padding: '10px 14px',
  borderRadius: 10,
  border: 'none',
  background: '#111827',
  color: 'white',
  cursor: 'pointer',
  fontWeight: 700,
};

const btnSecondary: React.CSSProperties = {
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid #d1d5db',
  background: 'white',
  cursor: 'pointer',
  fontWeight: 700,
};

function norm(v: string) {
  return (v || '').trim().toLowerCase();
}

// Normaliza para comparar nombres: sin acentos, sin puntos, espacios simples
function fold(v: string) {
  return (v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\./g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function firstWord(v: string) {
  return fold(v).split(' ')[0] || '';
}

type NameCheck =
  | { kind: 'exact'; name: string } // mismo nombre que uno del ranking (mayúsculas aparte)
  | { kind: 'similar'; candidates: string[] } // se parece: hay que preguntar
  | { kind: 'new' }; // no se parece a nadie

function checkName(typed: string, rankingNames: string[]): NameCheck {
  const exact = rankingNames.find((n) => norm(n) === norm(typed));
  if (exact) return { kind: 'exact', name: exact };
  const f = fold(typed);
  const fw = firstWord(typed);
  const candidates = rankingNames.filter((n) => fold(n) === f || (!!fw && firstWord(n) === fw));
  return candidates.length > 0 ? { kind: 'similar', candidates } : { kind: 'new' };
}

// "Es otra persona" no alcanza si el nombre es igual (salvo acentos) o es solo el mismo primer nombre
function isTooAmbiguous(typed: string, candidates: string[]) {
  const f = fold(typed);
  const single = !f.includes(' ');
  return candidates.some((c) => fold(c) === f || (single && firstWord(c) === f));
}

function firstWordCap(v: string) {
  const w = v.trim().split(/\s+/)[0] || '';
  return w.charAt(0).toUpperCase() + w.slice(1);
}

function hhmm(t: string | null) {
  return (t || '').slice(0, 5);
}

function isAutoMessage(s: Suggestion) {
  return !s.message || s.message.startsWith('Sacar turno ');
}

function formatWhen(date: string | null, time: string | null) {
  if (!date) return '';
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekday = dt.toLocaleDateString('es-AR', { weekday: 'long' });
  const cap = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  return `${cap} ${d}/${m} · ${hhmm(time)}`;
}

function isPast(date: string | null, time: string | null) {
  if (!date) return false;
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (hhmm(time) || '23:59').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime() < Date.now();
}

function todayISO() {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export default function SugerenciasTab({
  suggestions,
  responsesBySuggestionId,
  myPlayerName,
  playerNames,
  adminUnlocked,
  notifiedNames = [],
  adminAction,
  loadData,
}: Props) {
  const [author, setAuthor] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const [showCompanions, setShowCompanions] = useState(false);
  const [companions, setCompanions] = useState<string[]>(['', '', '']);
  const [saving, setSaving] = useState(false);
  const [addingFor, setAddingFor] = useState<number | null>(null);
  const [addName, setAddName] = useState('');
  const [nameQuestion, setNameQuestion] = useState<{
    typed: string;
    candidates: string[];
    resolve: (name: string | null) => void;
  } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [nameById, setNameById] = useState<Record<number, string>>({});

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editNote, setEditNote] = useState('');

  const me = myPlayerName.trim();
  const notified = useMemo(() => new Set(notifiedNames.map(fold)), [notifiedNames]);
  // El admin ve 🔔 al lado de quien recibe avisos (al resto hay que avisarle por WhatsApp)
  const bell = (name: string) => (adminUnlocked && notified.has(fold(name)) ? ' 🔔' : '');

  const open = useMemo(() => suggestions.filter((s) => s.status === 'open'), [suggestions]);

  const replacements = useMemo(
    () => open.filter((s) => s.is_urgent && !s.is_booking_request),
    [open]
  );

  // Propuestas de turno: completas primero, después por fecha/hora más cercana
  const proposals = useMemo(() => {
    const list = open.filter((s) => s.is_booking_request);
    const count = (s: Suggestion) => 1 + (responsesBySuggestionId.get(s.id) || []).length;
    return [...list].sort((a, b) => {
      const fullDiff = Number(count(b) >= MAX_PLAYERS) - Number(count(a) >= MAX_PLAYERS);
      if (fullDiff !== 0) return fullDiff;
      const ak = `${a.suggested_date || ''} ${hhmm(a.suggested_time)}`;
      const bk = `${b.suggested_date || ''} ${hhmm(b.suggested_time)}`;
      return ak.localeCompare(bk);
    });
  }, [open, responsesBySuggestionId]);

  function playersOf(s: Suggestion) {
    const names: string[] = [s.author_name];
    for (const r of responsesBySuggestionId.get(s.id) || []) {
      if (!names.some((n) => norm(n) === norm(r.responder_name))) names.push(r.responder_name);
    }
    return names;
  }

  function nameFor(id: number) {
    return me || (nameById[id] || '').trim();
  }

  function askWhichPlayer(typed: string, candidates: string[]) {
    return new Promise<string | null>((resolve) => {
      setNameQuestion({ typed, candidates, resolve });
    });
  }

  function answerNameQuestion(name: string | null) {
    nameQuestion?.resolve(name);
    setNameQuestion(null);
  }

  // Devuelve el nombre a usar (el del ranking si es la misma persona) o null si hay que corregirlo
  async function resolvePlayerName(typed: string): Promise<string | null> {
    const t = typed.trim();
    if (!t) return null;
    const check = checkName(t, playerNames);
    if (check.kind === 'exact') return check.name;
    if (check.kind === 'new') return t;

    const answer = await askWhichPlayer(t, check.candidates);
    if (answer === null) return null; // canceló
    if (answer !== '__other__') return answer;

    if (isTooAmbiguous(t, check.candidates)) {
      alert(
        `Ya hay ${check.candidates.join(', ')} en el ranking. ` +
          `Escribí nombre y apellido o inicial para diferenciarlo (ej: ${firstWordCap(t)} M).`
      );
      return null;
    }
    return t;
  }

  async function run(id: number | null, action: any) {
    setBusyId(id);
    const res = await adminAction(action);
    setBusyId(null);
    if (res.ok) await loadData();
    return res.ok;
  }

  async function createProposal() {
    if (!me && !author.trim()) return alert('Elegí tu jugador en Ranking o escribí tu nombre.');
    const name = me || (await resolvePlayerName(author));
    if (!name) return;
    if (!date || !time) return alert('Elegí día y hora.');
    if (isPast(date, time)) return alert('Ese horario ya pasó.');

    const players: string[] = [];
    for (const raw of showCompanions ? companions : []) {
      if (!raw.trim()) continue;
      const n = await resolvePlayerName(raw);
      if (!n) return;
      if (norm(n) === norm(name)) return alert(`${n} ya cuenta como jugador 1 (sos vos).`);
      if (players.some((p) => norm(p) === norm(n))) return alert(`${n} está repetido.`);
      players.push(n);
    }

    setSaving(true);
    const res = await adminAction({
      action: 'createSuggestion',
      author: name,
      date,
      time,
      message: note.trim(),
      players,
    });
    setSaving(false);
    if (!res.ok) return;

    setAuthor('');
    setDate('');
    setTime('');
    setNote('');
    setCompanions(['', '', '']);
    setShowCompanions(false);
    await loadData();
  }

  async function addPlayer(s: Suggestion) {
    if (!addName.trim()) return;
    const name = await resolvePlayerName(addName);
    if (!name) return;
    if (playersOf(s).some((p) => norm(p) === norm(name))) return alert(`${name} ya está en el turno.`);
    const ok = await run(s.id, { action: 'joinSuggestion', suggestionId: s.id, name });
    if (ok) {
      setAddName('');
      setAddingFor(null);
    }
  }

  async function removePlayer(s: Suggestion, name: string) {
    if (!window.confirm(`¿Sacar a ${name} de este turno?`)) return;
    await run(s.id, { action: 'leaveSuggestion', suggestionId: s.id, name });
  }

  async function join(s: Suggestion) {
    if (!nameFor(s.id)) return alert('Elegí tu jugador en Ranking o escribí tu nombre para sumarte.');
    const name = me || (await resolvePlayerName(nameFor(s.id)));
    if (!name) return;
    const ok = await run(s.id, { action: 'joinSuggestion', suggestionId: s.id, name });
    if (ok) setNameById((prev) => ({ ...prev, [s.id]: '' }));
  }

  async function leave(s: Suggestion) {
    const name = nameFor(s.id);
    if (!name) return;
    await run(s.id, { action: 'leaveSuggestion', suggestionId: s.id, name });
  }

  async function cancel(s: Suggestion) {
    if (!window.confirm('¿Cancelar esta propuesta de turno?')) return;
    await run(s.id, { action: 'cancelSuggestion', suggestionId: s.id, editorName: me });
  }

  async function book(s: Suggestion) {
    const n = playersOf(s).length;
    if (n < MAX_PLAYERS && !window.confirm(`Hay ${n} de ${MAX_PLAYERS}. ¿Sacar el turno igual?`)) return;
    await run(s.id, { action: 'bookSuggestion', suggestionId: s.id });
  }

  function startEdit(s: Suggestion) {
    setEditingId(s.id);
    setEditDate(s.suggested_date || '');
    setEditTime(hhmm(s.suggested_time));
    setEditNote(isAutoMessage(s) ? '' : s.message);
  }

  async function saveEdit(s: Suggestion) {
    if (!editDate || !editTime) return alert('Elegí día y hora.');
    const message = editNote.trim() || `Sacar turno ${editDate} ${editTime}`;
    const ok = await run(s.id, {
      action: 'editSuggestion',
      suggestionId: s.id,
      editorName: me,
      message,
      date: editDate,
      time: editTime,
    });
    if (ok) setEditingId(null);
  }

  async function copyForWhatsApp(s: Suggestion) {
    const players = playersOf(s);
    const missing = MAX_PLAYERS - players.length;
    const lines = [
      `🎾 Turno propuesto: ${formatWhen(s.suggested_date, s.suggested_time)}`,
      `${players.length}/${MAX_PLAYERS}: ${players.join(', ')}`,
      missing > 0 ? `Faltan ${missing}. ¡Sumate en la app!` : '¡Completo!',
    ];
    if (!isAutoMessage(s)) lines.splice(1, 0, s.message);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      alert('Mensaje copiado');
    } catch {
      alert('No se pudo copiar automáticamente.');
    }
  }

  function renderNameInput(s: Suggestion) {
    if (me) return null;
    return (
      <input
        type="text"
        value={nameById[s.id] || ''}
        onChange={(e) => setNameById((prev) => ({ ...prev, [s.id]: e.target.value }))}
        placeholder="Tu nombre"
        style={{ ...input, minWidth: 150 }}
      />
    );
  }

  function renderProposal(s: Suggestion) {
    const players = playersOf(s);
    const count = players.length;
    const full = count >= MAX_PLAYERS;
    const noCourt = s.booking_status === 'not_available';
    const past = isPast(s.suggested_date, s.suggested_time);
    const myName = nameFor(s.id);
    const isAuthor = !!myName && norm(myName) === norm(s.author_name);
    const joined = !!myName && !isAuthor && players.some((p) => norm(p) === norm(myName));
    const canEdit = adminUnlocked || (!!me && norm(me) === norm(s.author_name));
    const busy = busyId === s.id;

    const accent = noCourt ? '#b91c1c' : full ? '#047857' : '#c2410c';
    const bg = noCourt ? '#fef2f2' : full ? '#ecfdf5' : '#fff7ed';

    return (
      <div
        key={s.id}
        style={{
          border: `2px solid ${accent}`,
          background: bg,
          borderRadius: 14,
          padding: 14,
          marginBottom: 12,
          opacity: past ? 0.6 : 1,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ fontWeight: 800, fontSize: 18, color: '#111827' }}>
            📅 {formatWhen(s.suggested_date, s.suggested_time)}
          </div>
          <div
            style={{
              fontWeight: 800,
              fontSize: 14,
              color: 'white',
              background: accent,
              borderRadius: 999,
              padding: '4px 12px',
              whiteSpace: 'nowrap',
            }}
          >
            {count}/{MAX_PLAYERS}
          </div>
        </div>

        {/* 4 lugares: se ve de un vistazo cuántos faltan */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6, marginTop: 10 }}>
          {Array.from({ length: MAX_PLAYERS }).map((_, i) => (
            <div
              key={i}
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: players[i] ? 'white' : 'transparent',
                border: players[i] ? '1px solid #e5e7eb' : '1px dashed #cbd5e1',
                color: players[i] ? '#111827' : '#94a3b8',
                fontWeight: players[i] ? 700 : 400,
                fontSize: 14,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span>{players[i] ? `${players[i]}${bell(players[i])}` : 'Lugar libre'}</span>
                {canEdit && i > 0 && players[i] && !past && (
                  <button
                    onClick={() => removePlayer(s, players[i])}
                    disabled={busy}
                    aria-label={`Sacar a ${players[i]}`}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: '#94a3b8',
                      cursor: 'pointer',
                      fontSize: 16,
                      lineHeight: 1,
                      padding: 0,
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {!isAutoMessage(s) && (
          <div style={{ marginTop: 10, color: '#374151', fontSize: 14 }}>💬 {s.message}</div>
        )}

        <div style={{ marginTop: 10, fontWeight: 700, fontSize: 14, color: accent }}>
          {past
            ? '⏰ Este horario ya pasó'
            : noCourt
              ? `❌ No hay cancha a esa hora. ${s.author_name} puede cambiar el horario.`
              : full
                ? '✅ ¡Completo! El admin saca el turno.'
                : `Faltan ${MAX_PLAYERS - count}`}
        </div>

        {editingId === s.id && (
          <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input type="date" value={editDate} min={todayISO()} onChange={(e) => setEditDate(e.target.value)} style={input} />
              <input type="time" value={editTime} onChange={(e) => setEditTime(e.target.value)} style={input} />
            </div>
            <input
              type="text"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder="Nota (opcional)"
              style={input}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => saveEdit(s)} disabled={busy} style={{ ...btnPrimary, opacity: busy ? 0.6 : 1 }}>
                {busy ? 'Guardando…' : 'Guardar'}
              </button>
              <button onClick={() => setEditingId(null)} style={btnSecondary}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {addingFor === s.id && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <input
              type="text"
              list="padel-player-names"
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="Nombre del jugador"
              autoFocus
              style={{ ...input, minWidth: 170 }}
            />
            <button onClick={() => addPlayer(s)} disabled={busy} style={{ ...btnPrimary, opacity: busy ? 0.6 : 1 }}>
              Agregar
            </button>
            <button
              onClick={() => {
                setAddingFor(null);
                setAddName('');
              }}
              style={btnSecondary}
            >
              Cancelar
            </button>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          {!isAuthor && !joined && !full && !noCourt && !past && (
            <>
              {renderNameInput(s)}
              <button onClick={() => join(s)} disabled={busy} style={{ ...btnPrimary, opacity: busy ? 0.6 : 1 }}>
                Me sumo
              </button>
            </>
          )}

          {joined && (
            <button onClick={() => leave(s)} disabled={busy} style={btnSecondary}>
              Me bajo
            </button>
          )}

          {!past && (
            <button onClick={() => copyForWhatsApp(s)} style={btnSecondary}>
              Copiar para WhatsApp
            </button>
          )}

          {canEdit && !full && !noCourt && !past && addingFor !== s.id && (
            <button
              onClick={() => {
                setAddingFor(s.id);
                setAddName('');
              }}
              style={btnSecondary}
            >
              + Agregar jugador
            </button>
          )}

          {canEdit && editingId !== s.id && (
            <button onClick={() => startEdit(s)} style={btnSecondary}>
              Cambiar horario
            </button>
          )}

          {canEdit && (
            <button onClick={() => cancel(s)} disabled={busy} style={btnSecondary}>
              Cancelar propuesta
            </button>
          )}
        </div>

        {adminUnlocked && (
          <div
            style={{
              display: 'flex',
              gap: 8,
              flexWrap: 'wrap',
              marginTop: 12,
              paddingTop: 12,
              borderTop: '1px dashed #cbd5e1',
            }}
          >
            <span style={{ fontSize: 12, color: '#64748b', alignSelf: 'center' }}>Admin:</span>
            <button
              onClick={() => book(s)}
              disabled={busy}
              style={{ ...btnPrimary, background: full ? '#047857' : '#111827' }}
            >
              Turno sacado
            </button>
            {!noCourt && (
              <button onClick={() => run(s.id, { action: 'markSuggestionNotAvailable', suggestionId: s.id })} style={btnSecondary}>
                No hay cancha
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderReplacement(s: Suggestion) {
    const responses = responsesBySuggestionId.get(s.id) || [];
    const myName = nameFor(s.id);
    const joined = !!myName && responses.some((r) => norm(r.responder_name) === norm(myName));
    const busy = busyId === s.id;

    return (
      <div
        key={s.id}
        style={{
          border: '1px solid #fecaca',
          background: '#fef2f2',
          borderRadius: 14,
          padding: 14,
          marginBottom: 12,
        }}
      >
        <div style={{ fontWeight: 800, color: '#991b1b' }}>
          🚨 Falta 1 · {formatWhen(s.suggested_date, s.suggested_time)}
        </div>
        <div style={{ marginTop: 6, color: '#111827', fontSize: 14 }}>{s.message}</div>
        {responses.length > 0 && (
          <div style={{ marginTop: 8, fontSize: 13, color: '#374151' }}>
            <strong>Se ofrecieron:</strong> {responses.map((r) => r.responder_name).join(', ')}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {!joined && (
            <>
              {renderNameInput(s)}
              <button onClick={() => join(s)} disabled={busy} style={btnPrimary}>
                Puedo ir
              </button>
            </>
          )}
          {joined && (
            <button onClick={() => leave(s)} disabled={busy} style={btnSecondary}>
              Ya no puedo
            </button>
          )}
          {adminUnlocked && (
            <button onClick={() => run(s.id, { action: 'closeSuggestion', suggestionId: s.id })} style={btnSecondary}>
              Cerrar
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {nameQuestion && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 1000,
          }}
        >
          <div style={{ ...card, maxWidth: 360, width: '100%', display: 'grid', gap: 10 }}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>¿«{nameQuestion.typed}» es alguien del ranking?</div>
            <div style={{ fontSize: 13, color: '#64748b' }}>
              Si es otra persona, tiene que tener un nombre distinto para que sus partidos no se le sumen a otro.
            </div>
            {nameQuestion.candidates.map((c) => (
              <button key={c} onClick={() => answerNameQuestion(c)} style={btnPrimary}>
                Sí, es {c}
              </button>
            ))}
            <button onClick={() => answerNameQuestion('__other__')} style={btnSecondary}>
              Es otra persona
            </button>
            <button
              onClick={() => answerNameQuestion(null)}
              style={{ ...btnSecondary, border: 'none', color: '#64748b' }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      <datalist id="padel-player-names">
        {playerNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      {replacements.length > 0 && (
        <div style={{ ...card, border: '1px solid #fecaca' }}>
          <h2 style={{ marginTop: 0, color: '#991b1b' }}>Reemplazos urgentes</h2>
          {replacements.map(renderReplacement)}
        </div>
      )}

      <div style={card}>
        <h2 style={{ marginTop: 0, marginBottom: 4 }}>Proponer turno</h2>
        <div style={{ fontSize: 13, color: '#64748b', marginBottom: 12 }}>
          Elegí día y hora. Vos ya contás como jugador; si ya sabés con quién jugás, agregalos. Cuando estén los 4, se saca el turno.
        </div>

        <div style={{ display: 'grid', gap: 10 }}>
          {!me && (
            <input
              type="text"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="Tu nombre"
              style={input}
            />
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 4 }}>Día</div>
              <input type="date" value={date} min={todayISO()} onChange={(e) => setDate(e.target.value)} style={input} />
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 4 }}>Hora</div>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={input} />
            </div>
          </div>

          {!showCompanions ? (
            <div>
              <button onClick={() => setShowCompanions(true)} style={btnSecondary}>
                + Ya tengo jugadores
              </button>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 6 }}>
              <div style={{ fontSize: 12, color: '#64748b' }}>
                Jugadores confirmados (opcional). Dejá vacío el lugar que falta.
              </div>
              <div style={{ ...input, background: '#f8fafc', color: '#475569' }}>
                1. {me || author.trim() || 'Vos'}
              </div>
              {companions.map((value, i) => (
                <input
                  key={i}
                  type="text"
                  list="padel-player-names"
                  value={value}
                  onChange={(e) =>
                    setCompanions((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))
                  }
                  placeholder={`${i + 2}. Jugador (opcional)`}
                  style={input}
                />
              ))}
              <div>
                <button
                  onClick={() => {
                    setCompanions(['', '', '']);
                    setShowCompanions(false);
                  }}
                  style={{ ...btnSecondary, padding: '6px 10px', fontSize: 13 }}
                >
                  Quitar jugadores
                </button>
              </div>
            </div>
          )}

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Nota (opcional). Ej: soy principiante"
            style={input}
          />

          <div>
            <button
              onClick={createProposal}
              disabled={saving}
              style={{ ...btnPrimary, padding: '12px 16px', opacity: saving ? 0.7 : 1 }}
            >
              {saving ? 'Publicando…' : 'Publicar turno'}
            </button>
          </div>
        </div>
      </div>

      <div style={card}>
        <h2 style={{ marginTop: 0 }}>Turnos propuestos</h2>
        {proposals.length === 0 ? (
          <div style={{ color: '#64748b' }}>No hay turnos propuestos. ¡Proponé uno!</div>
        ) : (
          proposals.map(renderProposal)
        )}
      </div>
    </div>
  );
}
