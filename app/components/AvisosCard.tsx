'use client';

import React from 'react';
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
