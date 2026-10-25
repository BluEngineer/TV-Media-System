// Valve's text KeyValues (libraryfolders.vdf, appmanifest_*.acf). Keys are
// lower-cased: Steam isn't consistent about case ("AppState", "appid", "StateFlags").

export interface Vdf {
  [key: string]: string | Vdf;
}

export function parseVdf(text: string): Vdf {
  let i = 0;
  const n = text.length;

  function skip(): void {
    while (i < n) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '﻿') i++;
      else if (c === '/' && text[i + 1] === '/') while (i < n && text[i] !== '\n') i++;
      else break;
    }
  }

  function token(): string | null {
    skip();
    if (i >= n) return null;
    const c = text[i];
    if (c === '{' || c === '}') {
      i++;
      return c;
    }
    if (c === '"') {
      i++;
      let out = '';
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) {
          const e = text[i + 1];
          out += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          i += 2;
        } else out += text[i++];
      }
      i++;
      return out;
    }
    // Unquoted token (rare, old files).
    const start = i;
    while (i < n && !/[\s{}"]/.test(text[i])) i++;
    return text.slice(start, i);
  }

  function object(): Vdf {
    const out: Vdf = {};
    for (;;) {
      const key = token();
      if (key === null || key === '}') return out;
      const value = token();
      if (value === null) return out;
      out[key.toLowerCase()] = value === '{' ? object() : value;
    }
  }

  return object();
}

export function sub(v: Vdf | string | undefined, key: string): Vdf | undefined {
  const x = typeof v === 'object' ? v[key.toLowerCase()] : undefined;
  return typeof x === 'object' ? x : undefined;
}

export function str(v: Vdf | string | undefined, key: string): string | undefined {
  const x = typeof v === 'object' ? v[key.toLowerCase()] : undefined;
  return typeof x === 'string' ? x : undefined;
}
