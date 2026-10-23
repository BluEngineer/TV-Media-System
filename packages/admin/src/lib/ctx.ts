// Shared context for settings sections: the agent client, a toast helper and the main Save.
import { getContext, setContext } from 'svelte';
import type { AgentClient } from '@tvos/ui';

export interface AdminCtx {
  client: AgentClient;
  toast: (text: string, kind?: 'ok' | 'err') => void;
  /** Same as the main Save button. */
  save: () => Promise<void>;
}

const KEY = Symbol('admin');

export function provide(ctx: AdminCtx): void {
  setContext(KEY, ctx);
}

export function admin(): AdminCtx {
  return getContext<AdminCtx>(KEY);
}

/** Debounces calls (live preview, accent). */
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): (...a: A) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: A) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export function fmtTime(t: number | null | undefined): string {
  if (!t) return '—';
  const d = new Date(t);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}
