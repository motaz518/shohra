import { useEffect, useRef, useState } from 'react';
import { sseUrl } from './api';

/**
 * Subscribe to the server-sent event stream. Returns connection state.
 * Handlers are kept in a ref so re-renders do not reconnect the stream.
 */
export function useSse(token: string | null, handlers: Record<string, (data: unknown) => void>, enabled = true): boolean {
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled || !token || typeof EventSource === 'undefined') {
      setConnected(false);
      return;
    }
    const es = new EventSource(sseUrl(token));
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    const names = Object.keys(handlersRef.current);
    for (const name of names) {
      es.addEventListener(name, (ev) => {
        try {
          handlersRef.current[name]?.(JSON.parse((ev as MessageEvent).data));
        } catch {
          /* ignore malformed frame */
        }
      });
    }
    es.addEventListener('hello', () => setConnected(true));
    return () => {
      es.close();
      setConnected(false);
    };
  }, [token, enabled]);

  return connected;
}

/** Poll an async loader every `ms` while enabled, pausing when the tab is hidden. */
export function usePolling(fn: () => void | Promise<void>, ms: number, enabled = true): void {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (document.visibilityState === 'visible') void fnRef.current();
    };
    const id = window.setInterval(tick, ms);
    return () => window.clearInterval(id);
  }, [ms, enabled]);
}
