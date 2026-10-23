// Agent client shared by TV, phone and Advanced Settings: WebSocket with the full
// state + merge patches, request/reply, reconnect, and an authenticated fetch.

import { writable, type Readable } from 'svelte/store';
import { applyPatch, type ClientMessage, type Role, type ServerMessage, type ShellCommand, type TvState } from '@tvos/shared';

export type ConnStatus = 'connecting' | 'open' | 'closed' | 'unpaired';

export interface ClientOptions {
  token?: string | null;
  /** Re-reads the token before reconnecting (the TV shell asks Electron, which reads the token file). */
  tokenProvider?: () => Promise<string | null>;
  /** Dev only: role to assume on a loopback connection without a token. */
  as?: Role;
  /** Agent origin; defaults to the page origin. */
  origin?: string;
}

type Listener<T> = (v: T) => void;

export interface AgentClient {
  state: Readable<TvState | null>;
  status: Readable<ConnStatus>;
  me: Readable<{ role: Role; deviceId: string; deviceName: string } | null>;
  /** Milliseconds to add to Date.now() to get the agent's clock. */
  serverOffset(): number;
  start(): Promise<void>;
  send(msg: ClientMessage): void;
  request<T = unknown>(msg: ClientMessage, timeoutMs?: number): Promise<T>;
  onShell(cb: Listener<ShellCommand>): () => void;
  onNotice(cb: Listener<{ level: string; text: string }>): () => void;
  api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T>;
  setToken(token: string | null): void;
  token(): string | null;
}

export function createClient(opts: ClientOptions = {}): AgentClient {
  const state = writable<TvState | null>(null);
  const status = writable<ConnStatus>('connecting');
  const me = writable<{ role: Role; deviceId: string; deviceName: string } | null>(null);
  const origin = opts.origin ?? location.origin;
  let token = opts.token ?? null;
  let ws: WebSocket | null = null;
  let nextId = 1;
  let offset = 0;
  let backoff = 400;
  let stopped = false;
  let current: TvState | null = null;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: number }>();
  const shellListeners = new Set<Listener<ShellCommand>>();
  const noticeListeners = new Set<Listener<{ level: string; text: string }>>();

  function wsUrl(): string {
    const u = new URL('/ws', origin);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    if (token) u.searchParams.set('token', token);
    else if (opts.as) u.searchParams.set('as', opts.as);
    return u.toString();
  }

  function onMessage(ev: MessageEvent): void {
    let m: ServerMessage;
    try {
      m = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    switch (m.t) {
      case 'hello':
        offset = m.serverTime - Date.now();
        current = m.state;
        state.set(current);
        me.set({ role: m.role, deviceId: m.deviceId, deviceName: m.deviceName });
        break;
      case 'state':
        current = m.state;
        state.set(current);
        break;
      case 'patch':
        if (current) {
          current = applyPatch(current, m.patch);
          state.set(current);
        }
        break;
      case 'reply': {
        const p = pending.get(m.id);
        if (p) {
          pending.delete(m.id);
          clearTimeout(p.timer);
          if (m.ok) p.resolve(m.data);
          else p.reject(new Error(m.error ?? 'Request failed'));
        }
        break;
      }
      case 'shell':
        for (const l of shellListeners) l(m.command);
        break;
      case 'notice':
        for (const l of noticeListeners) l(m);
        break;
      case 'revoked':
        stopped = true;
        token = null;
        status.set('unpaired');
        break;
      case 'pong':
        break;
    }
  }

  function connect(): void {
    if (stopped) return;
    status.set('connecting');
    const sock = new WebSocket(wsUrl());
    ws = sock;
    sock.onopen = () => {
      backoff = 400;
      status.set('open');
    };
    sock.onmessage = onMessage;
    sock.onclose = () => {
      ws = null;
      for (const [, p] of pending) {
        clearTimeout(p.timer);
        p.reject(new Error('Disconnected'));
      }
      pending.clear();
      if (stopped) return;
      status.set('closed');
      setTimeout(() => void reconnect(), backoff);
      backoff = Math.min(backoff * 1.7, 5000);
    };
  }

  async function reconnect(): Promise<void> {
    if (opts.tokenProvider) {
      try {
        const fresh = await opts.tokenProvider();
        if (fresh) token = fresh;
      } catch {
        /* keep the old token */
      }
    }
    connect();
  }

  async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(init.json);
    }
    const url = new URL(path, origin);
    if (!token && opts.as) url.searchParams.set('as', opts.as);
    const res = await fetch(url, { ...init, headers, body, credentials: 'same-origin' });
    const text = await res.text();
    const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
    if (!res.ok) throw new Error((data && typeof data === 'object' && 'error' in data ? String(data.error) : null) ?? `HTTP ${res.status}`);
    return data as T;
  }

  return {
    state,
    status,
    me,
    serverOffset: () => offset,
    async start() {
      stopped = false;
      // Check the token first so an unpaired device shows the pairing screen instead of reconnecting forever.
      try {
        await api('/api/session', { method: 'POST' });
      } catch (e) {
        if (String((e as Error).message).match(/Not paired|401/)) {
          status.set('unpaired');
          return;
        }
      }
      connect();
    },
    send(msg) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    },
    request<T>(msg: ClientMessage, timeoutMs = 10_000) {
      return new Promise<T>((resolve, reject) => {
        if (ws?.readyState !== WebSocket.OPEN) {
          reject(new Error('Not connected'));
          return;
        }
        const id = nextId++;
        const timer = window.setTimeout(() => {
          pending.delete(id);
          reject(new Error('Timed out'));
        }, timeoutMs);
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
        ws.send(JSON.stringify({ ...msg, id }));
      });
    },
    onShell(cb) {
      shellListeners.add(cb);
      return () => shellListeners.delete(cb);
    },
    onNotice(cb) {
      noticeListeners.add(cb);
      return () => noticeListeners.delete(cb);
    },
    api,
    setToken(t) {
      token = t;
    },
    token: () => token,
  };
}

/** Throttles a sender to one call per animation frame, keeping the latest value. */
export function perFrame<T>(fn: (v: T) => void): (v: T) => void {
  let pendingValue: T | undefined;
  let scheduled = false;
  return (v: T) => {
    pendingValue = v;
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      fn(pendingValue as T);
    });
  };
}
