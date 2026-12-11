'use client';

import React, { useEffect, useState } from 'react';
import type { usePush } from '../lib/usePush';

type Push = ReturnType<typeof usePush>;

const btnPrimary: React.CSSProperties = {
  padding: '9px 14px',
  borderRadius: 10,
  border: 'none',
  background: '#111827',
  color: 'white',
  cursor: 'pointer',
  fontWeight: 700,
};

const btnLink: React.CSSProperties = {
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: '#2563eb',
  cursor: 'pointer',
  fontWeight: 700,
  fontSize: 13,
};

const DISMISS_KEY = 'avisosBannerDismissed';

// Aviso para jugadores: "Turno confirmado" cuando el admin saca un turno donde estás.
// variant="banner": arriba de todo, solo si todavía no lo activó (se puede cerrar).
// variant="compact": en Sugerencias, siempre visible con el estado.
export function AvisosJugador({
  push,
  myPlayerName,
  variant,
}: {
  push: Push;
  myPlayerName: string;
  variant: 'banner' | 'compact';
}) {
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    setDismissed(window.localStorage.getItem(DISMISS_KEY) === '1');
  }, []);

  const { support, status, busy } = push;
  const me = myPlayerName.trim();
  const on = !!status.playerName;

  if (support === 'checking' || support === 'unsupported') return null;
  if (variant === 'banner' && (on || dismissed)) return null;

  function dismiss() {
    window.localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  }

  const box: React.CSSProperties =
    variant === 'banner'
      ? {
          background: '#eff6ff',
          border: '1px solid #bfdbfe',
          color: '#1e3a8a',
          borderRadius: 16,
          padding: 14,
          marginBottom: 16,
        }
      : {
          background: on ? '#f0fdf4' : '#eff6ff',
          border: `1px solid ${on ? '#bbf7d0' : '#bfdbfe'}`,
          color: on ? '#14532d' : '#1e3a8a',
          borderRadius: 14,
          padding: 12,
          marginBottom: 12,
          fontSize: 14,
        };

  let content: React.ReactNode;
  if (on) {
    content = (
      <div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 700 }}>🔔 Avisos activados para {status.playerName}</span>
          <button onClick={push.test} disabled={busy} style={btnLink}>
            Probar
          </button>
          <button onClick={() => push.disable('player')} disabled={busy} style={{ ...btnLink, color: '#64748b' }}>
            Desactivar
          </button>
        </div>
        <div style={{ marginTop: 6, fontSize: 13 }}>Te avisamos cuando se confirma tu turno y cuando a un turno le falta 1 jugador.</div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={status.newProposals}
            disabled={busy}
            onChange={(e) => push.setNewProposals(e.target.checked)}
          />
          Avisarme también cuando alguien proponga un turno nuevo
        </label>
      </div>
    );
  } else if (support === 'needs-install') {
    content = (
      <div>
        <div style={{ fontWeight: 800 }}>🔔 Recibí un aviso cuando se confirme tu turno</div>
        <div style={{ marginTop: 4, fontSize: 13 }}>
          En iPhone funciona solo desde la app instalada: en Safari tocá Compartir → “Agregar a inicio” y abrila desde
          el ícono.
        </div>
      </div>
    );
  } else if (support === 'denied') {
    content = (
      <div style={{ fontSize: 13 }}>
        🔕 Los avisos están bloqueados en este teléfono. Activalos en Ajustes → Notificaciones → Greenwich Padel.
      </div>
    );
  } else {
    content = (
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontWeight: 800 }}>🔔 Recibí un aviso cuando se confirme tu turno</div>
          {!me && <div style={{ marginTop: 4, fontSize: 13 }}>Primero elegí tu jugador en la pestaña Ranking.</div>}
        </div>
        {me && (
          <button
            onClick={() => push.enable({ role: 'player', playerName: me })}
            disabled={busy}
            style={{ ...btnPrimary, opacity: busy ? 0.6 : 1 }}
          >
            {busy ? 'Activando…' : 'Activar avisos'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div style={box}>
      {content}
      {variant === 'banner' && (
        <button onClick={dismiss} style={{ ...btnLink, color: '#64748b', marginTop: 8, fontWeight: 600 }}>
          Ahora no
        </button>
      )}
    </div>
  );
}

// Aviso para el admin: "Turno listo para sacar" cuando una propuesta llega a 4.
export function AvisosAdmin({ push, pin }: { push: Push; pin: string }) {
  const { support, status, busy } = push;
  if (support === 'checking') return null;

  let content: React.ReactNode;
  if (status.isAdmin) {
    content = (
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 700, color: '#14532d' }}>🔔 Te aviso cuando una propuesta llegue a 4</span>
        <button onClick={push.test} disabled={busy} style={btnLink}>
          Probar
        </button>
        <button onClick={() => push.disable('admin')} disabled={busy} style={{ ...btnLink, color: '#64748b' }}>
          Desactivar
        </button>
      </div>
    );
  } else if (support === 'ok') {
    content = (
      <button
        onClick={() => push.enable({ role: 'admin', pin })}
        disabled={busy}
        style={{ ...btnPrimary, opacity: busy ? 0.6 : 1 }}
      >
        {busy ? 'Activando…' : '🔔 Avisarme cuando un turno llegue a 4'}
      </button>
    );
  } else if (support === 'needs-install') {
    content = <span style={{ fontSize: 13 }}>Para recibir avisos, abrí la app desde el ícono de la pantalla de inicio.</span>;
  } else if (support === 'denied') {
    content = <span style={{ fontSize: 13 }}>Los avisos están bloqueados en este teléfono (Ajustes → Notificaciones).</span>;
  } else {
    content = <span style={{ fontSize: 13 }}>Este navegador no soporta avisos.</span>;
  }

  return (
    <div style={{ marginTop: 18, paddingTop: 18, borderTop: '1px solid #e5e7eb' }}>
      <h3 style={{ marginTop: 0 }}>Avisos</h3>
      {content}
    </div>
  );
}
