// JSON merge-patch (RFC 7386 semantics) between state snapshots.
// Arrays are replaced wholesale; `null` deletes a key.

export type MergePatch<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: MergePatch<T[K]> | null }
    : T;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) if (!deepEqual(a[k], b[k])) return false;
    return true;
  }
  return false;
}

/** Returns the merge patch that turns `prev` into `next`, or undefined when equal. */
export function diff(prev: unknown, next: unknown): unknown {
  if (deepEqual(prev, next)) return undefined;
  if (!isPlainObject(prev) || !isPlainObject(next)) return next === undefined ? null : next;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(next)) {
    const d = diff(prev[k], next[k]);
    if (d !== undefined) out[k] = d;
  }
  for (const k of Object.keys(prev)) {
    if (!(k in next)) out[k] = null;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Applies a merge patch immutably: unchanged branches keep their identity so
 * UI frameworks can skip work on them.
 */
export function applyPatch<T>(target: T, patch: unknown): T {
  if (!isPlainObject(patch)) return patch as T;
  const base: Record<string, unknown> = isPlainObject(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete base[k];
    else base[k] = isPlainObject(v) ? applyPatch(base[k], v) : v;
  }
  return base as T;
}

export function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export type { Json };
