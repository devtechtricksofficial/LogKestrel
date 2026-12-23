import type { DemoStatus, Incident, Service, User } from '@logkestrel/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from './api.ts';

export const useUser = () =>
  useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<User>('/auth/me'),
    staleTime: Number.POSITIVE_INFINITY,
  });
export const useIsAdmin = () => useUser().data?.role === 'admin';

export const useServices = () =>
  useQuery({ queryKey: ['services'], queryFn: () => api.get<Service[]>('/services') });

export const useIncidents = () =>
  useQuery({
    queryKey: ['incidents'],
    queryFn: () => api.get<Incident[]>('/alerts/incidents'),
    refetchInterval: 15_000,
  });

export const useDemo = () =>
  useQuery({ queryKey: ['demo'], queryFn: () => api.get<DemoStatus>('/demo'), staleTime: 30_000 });

export type StreamState = 'connecting' | 'open' | 'lost';

/** Subscribes to a server-sent event stream. The browser reconnects by itself. */
export function useEventStream<T>(url: string | null, event: string, onData: (data: T) => void): StreamState {
  const [state, setState] = useState<StreamState>('connecting');
  const handler = useRef(onData);
  useEffect(() => {
    handler.current = onData;
  });
  useEffect(() => {
    if (!url) return;
    setState('connecting');
    const source = new EventSource(url);
    source.onopen = () => setState('open');
    source.onerror = () => setState('lost');
    source.addEventListener(event, (e) => handler.current(JSON.parse((e as MessageEvent<string>).data)));
    return () => source.close();
  }, [url, event]);
  return state;
}

export function useNow(intervalMs: number, active = true): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, active]);
  return now;
}

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · LogKestrel`;
  }, [title]);
}
