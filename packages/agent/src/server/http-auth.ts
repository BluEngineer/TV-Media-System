// Resolves who is calling: Bearer token, the `tvos` cookie (set at pairing so
// <img> and media requests authenticate), or ?token=. In dev mode, loopback
// requests without a token are trusted (role picked with ?as=shell|owner|guest).

import type { IncomingMessage } from 'node:http';
import type { Ctx } from '../ctx';
import type { Principal } from '../auth';
import { DEV } from '../paths';

export const COOKIE = 'tvos';

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function tokenFromRequest(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  const url = new URL(req.url ?? '/', 'http://local');
  const q = url.searchParams.get('token');
  if (q) return q;
  return parseCookies(req.headers.cookie)[COOKIE] ?? null;
}

function isLoopback(addr: string | undefined): boolean {
  return !!addr && (addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1');
}

export function principalFromRequest(ctx: Ctx, req: IncomingMessage): Principal | null {
  const p = ctx.auth.verify(tokenFromRequest(req));
  if (p) return p;
  if (DEV && isLoopback(req.socket.remoteAddress) && !req.headers['tailscale-user-login']) {
    const as = new URL(req.url ?? '/', 'http://local').searchParams.get('as');
    if (as === 'shell') return { role: 'shell', deviceId: 'shell', name: 'TV (dev)' };
    if (as === 'guest') return { role: 'guest', deviceId: 'dev-guest', name: 'Guest (dev)' };
    return { role: 'owner', deviceId: 'dev-owner', name: 'Dev' };
  }
  return null;
}

export function cookieHeader(token: string, secure: boolean): string {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${400 * 86400}${secure ? '; Secure' : ''}`;
}

export function clearCookieHeader(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}
