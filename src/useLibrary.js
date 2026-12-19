import { useCallback, useEffect, useRef, useState } from 'react';
import seed from '../server/seed.json';

const LS_KEY = 'bookshelf.library.v1';
const POLL_MS = 12000;

function readLocal() {
  try { const raw = localStorage.getItem(LS_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function writeLocal(lib) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(lib)); } catch { /* storage full or blocked */ }
}

// Library state with server sync. Falls back to browser storage if the server is unreachable.
export function useLibrary({ onNotice } = {}) {
  const [lib, setLib] = useState(null);
  const [sync, setSync] = useState('loading'); // loading | synced | saving | offline
  const versionRef = useRef(0);
  const libRef = useRef(null);
  const pendingRef = useRef(false);
  const timerRef = useRef(null);
  const pausedRef = useRef(false);
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;

  const adopt = useCallback((next) => {
    versionRef.current = next.version || 0;
    libRef.current = next;
    setLib(next);
    writeLocal(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/library').then(r => (r.ok ? r.json() : Promise.reject(r))).then(data => {
      if (cancelled) return;
      adopt(data); setSync('synced');
    }).catch(() => {
      if (cancelled) return;
      const local = readLocal() || structuredClone(seed);
      adopt(local); setSync('offline');
    });
    return () => { cancelled = true; };
  }, [adopt]);

  const save = useCallback(async () => {
    timerRef.current = null;
    if (!pendingRef.current) return;
    pendingRef.current = false;
    setSync('saving');
    try {
      const res = await fetch('/api/library', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseVersion: versionRef.current, library: libRef.current }),
      });
      if (res.status === 409) {
        const { library } = await res.json();
        adopt(library);
        noticeRef.current?.('Your shelf changed on another device, so it was reloaded.');
      } else if (res.ok) {
        const { version } = await res.json();
        versionRef.current = version;
        libRef.current = { ...libRef.current, version };
      } else throw new Error(res.statusText);
      setSync(pendingRef.current ? 'saving' : 'synced');
      if (pendingRef.current) schedule();
    } catch {
      pendingRef.current = true;
      setSync('offline');
      timerRef.current = setTimeout(save, 8000);
    }
  }, [adopt]); // eslint-disable-line react-hooks/exhaustive-deps

  const schedule = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(save, 450);
  }, [save]);

  const update = useCallback((fn, { persist = true } = {}) => {
    const next = fn(structuredClone(libRef.current));
    if (!next) return;
    libRef.current = next;
    setLib(next);
    writeLocal(next);
    if (persist) { pendingRef.current = true; if (!pausedRef.current) schedule(); }
  }, [schedule]);

  const flush = useCallback(() => { if (pendingRef.current) schedule(); }, [schedule]);
  const pause = useCallback((p) => { pausedRef.current = p; if (!p) flush(); }, [flush]);

  // Pick up changes made on other devices.
  useEffect(() => {
    const poll = async () => {
      if (pausedRef.current || pendingRef.current || document.hidden) return;
      try {
        const r = await fetch(`/api/library?since=${versionRef.current}`);
        if (!r.ok) return;
        const data = await r.json();
        if (!data.unchanged && !pendingRef.current && !pausedRef.current) adopt(data);
        setSync(s => (s === 'offline' ? 'synced' : s));
      } catch { /* offline, try later */ }
    };
    const id = setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', poll); };
  }, [adopt]);

  const replaceAll = useCallback((next) => {
    update(() => ({ ...next, version: versionRef.current }));
  }, [update]);

  return { lib, sync, update, pause, replaceAll, seed };
}
