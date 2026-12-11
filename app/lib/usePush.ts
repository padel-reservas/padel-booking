'use client';

import { useCallback, useEffect, useState } from 'react';

export type PushSupport =
  | 'checking'
  | 'ok' // se puede activar
  | 'needs-install' // iPhone/iPad en Safari: hay que abrir la app desde la pantalla de inicio
  | 'denied' // el usuario bloqueó los avisos
  | 'unsupported';

type DeviceStatus = { playerName: string | null; isAdmin: boolean; newProposals: boolean };

async function api(payload: Record<string, unknown>) {
  const res = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error (${res.status})`);
  return data;
}

function base64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function isIOS() {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

let registrationPromise: Promise<ServiceWorkerRegistration> | null = null;
function getRegistration() {
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready);
  }
  return registrationPromise;
}

export function usePush() {
  const [support, setSupport] = useState<PushSupport>('checking');
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [status, setStatus] = useState<DeviceStatus>({ playerName: null, isAdmin: false, newProposals: false });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const hasApis = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!hasApis) {
      setSupport(isIOS() && !isStandalone() ? 'needs-install' : 'unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      setSupport('denied');
      return;
    }
    setSupport('ok');
    try {
      const reg = await getRegistration();
      const sub = await reg.pushManager.getSubscription();
      if (!sub || Notification.permission !== 'granted') {
        setEndpoint(null);
        setStatus({ playerName: null, isAdmin: false, newProposals: false });
        return;
      }
      setEndpoint(sub.endpoint);
      const data = await api({ action: 'pushStatus', endpoint: sub.endpoint });
      setStatus({ playerName: data.playerName || null, isAdmin: !!data.isAdmin, newProposals: !!data.newProposals });
    } catch {
      // Si falla la consulta, lo dejamos como desactivado
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Pide permiso (tiene que ser desde un toque del usuario) y registra este teléfono
  const enable = useCallback(
    async (opts: { role: 'player'; playerName: string } | { role: 'admin'; pin: string }) => {
      setBusy(true);
      try {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          if (permission === 'denied') setSupport('denied');
          throw new Error('No diste permiso para avisos.');
        }
        const reg = await getRegistration();
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          const { publicKey } = await api({ action: 'pushConfig' });
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: base64ToUint8Array(publicKey),
          });
        }
        await api({
          action: 'pushSubscribe',
          subscription: sub.toJSON(),
          role: opts.role,
          playerName: opts.role === 'player' ? opts.playerName : undefined,
          pin: opts.role === 'admin' ? opts.pin : undefined,
        });
        await refresh();
        return true;
      } catch (err) {
        alert(err instanceof Error ? err.message : 'No se pudieron activar los avisos.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  const disable = useCallback(
    async (role: 'player' | 'admin') => {
      if (!endpoint) return;
      setBusy(true);
      try {
        await api({ action: 'pushUnsubscribe', endpoint, role });
        await refresh();
      } catch (err) {
        alert(err instanceof Error ? err.message : 'No se pudieron desactivar los avisos.');
      } finally {
        setBusy(false);
      }
    },
    [endpoint, refresh]
  );

  const setNewProposals = useCallback(
    async (value: boolean) => {
      if (!endpoint) return;
      setBusy(true);
      try {
        await api({ action: 'pushSetPrefs', endpoint, newProposals: value });
        setStatus((prev) => ({ ...prev, newProposals: value }));
      } catch (err) {
        alert(err instanceof Error ? err.message : 'No se pudo guardar.');
      } finally {
        setBusy(false);
      }
    },
    [endpoint]
  );

  const test = useCallback(async () => {
    if (!endpoint) return;
    setBusy(true);
    try {
      await api({ action: 'pushTest', endpoint });
    } catch (err) {
      alert(err instanceof Error ? err.message : 'No se pudo mandar la prueba.');
    } finally {
      setBusy(false);
    }
  }, [endpoint]);

  return { support, endpoint, status, busy, enable, disable, test, setNewProposals, refresh };
}

export async function fetchSubscribedNames(pin: string): Promise<string[]> {
  try {
    const data = await api({ action: 'pushSubscribedNames', pin });
    return Array.isArray(data.names) ? data.names : [];
  } catch {
    return [];
  }
}
