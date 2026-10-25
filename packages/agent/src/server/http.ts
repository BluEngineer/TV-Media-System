// HTTP API (§8) + static apps: phone PWA at /, TV shell at /tv/, Advanced
// Settings at /admin/, processed art at /art/.

import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import QRCode from 'qrcode';
import { DEFAULT_PRESETS, normalizeHex, type AppEntry, type DecorConfig, type GameArtKind, type GameEdit, type PanelPicture, type Preset } from '@tvos/shared';
import { BUILTIN_HOLIDAYS } from '../services/decor';
import type { Ctx } from '../ctx';
import type { Principal } from '../auth';
import type { Config, NightConfig, Secrets } from '../config/schema';
import type { ExportBundle } from '../config/backups';
import { DEV, dirs } from '../paths';
import { createLog, errMsg, logSink, type Level } from '../log';
import { clearCookieHeader, cookieHeader, principalFromRequest, tokenFromRequest } from './http-auth';
import type { WsHub } from './ws';
import type { MediaKind } from '../services/media';
import type { ArtKind } from '../services/art';

const log = createLog('http');

type Role = 'owner' | 'guest' | 'any';

export async function createServer(ctx: Ctx, ws: WsHub) {
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024, trustProxy: true });
  await app.register(multipart, { limits: { fileSize: 1024 * 1024 * 1024, files: 10 } });

  const who = (req: FastifyRequest): Principal | null => principalFromRequest(ctx, req.raw);

  /** Guards a handler: 'owner' admits owner + shell, 'guest' admits everyone paired. */
  const guard = (role: Role, req: FastifyRequest, reply: FastifyReply): Principal | null => {
    const p = who(req);
    if (!p) {
      void reply.code(401).send({ error: 'Not paired' });
      return null;
    }
    if (role === 'owner' && p.role === 'guest') {
      void reply.code(403).send({ error: 'Owner only' });
      return null;
    }
    return p;
  };

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    log.debug('Request failed', { error: err.message });
    void reply.code(err.statusCode && err.statusCode >= 400 ? err.statusCode : 400).send({ error: err.message });
  });

  // ───── Health (unauthenticated, minimal) ─────
  app.get('/api/health', async () => ({
    ok: true,
    uptime: Math.round(process.uptime()),
    version: ctx.hub.s.system.version,
    panelOnline: ctx.hub.s.panel.online,
    shellConnected: ctx.hub.s.shell.connected,
    shellLastSeen: ctx.hub.s.shell.lastSeen,
  }));

  // ───── Pairing / session ─────
  app.post<{ Body: { code: string; name?: string } }>('/api/pair', async (req, reply) => {
    const res = ctx.auth.redeem(String(req.body?.code ?? ''), String(req.body?.name ?? ''));
    if (!res) return reply.code(403).send({ error: 'Code invalid or expired' });
    reply.header('Set-Cookie', cookieHeader(res.token, req.protocol === 'https'));
    return { token: res.token, role: res.device.role, deviceId: res.device.id, name: res.device.name, expiresAt: res.device.expiresAt };
  });

  app.post('/api/session', async (req, reply) => {
    const p = who(req);
    if (!p) return reply.code(401).send({ error: 'Not paired' });
    // Renew the 400-day cookie on every visit, so a phone stays paired even if the
    // browser clears the token it keeps in local storage.
    const t = tokenFromRequest(req.raw);
    if (t && ctx.auth.verify(t)) reply.header('Set-Cookie', cookieHeader(t, req.protocol === 'https'));
    return { role: p.role, deviceId: p.deviceId, name: p.name };
  });

  /** "Unpair this phone": forgets the device here, not just in the phone's storage. */
  app.delete('/api/session', async (req, reply) => {
    const p = who(req);
    if (p && (p.role === 'owner' || p.role === 'guest') && ctx.auth.revoke(p.deviceId)) {
      log.info('Device unpaired itself', { id: p.deviceId, name: p.name });
      ws.disconnectDevice(p.deviceId);
    }
    reply.header('Set-Cookie', clearCookieHeader());
    return { ok: true };
  });

  app.get<{ Querystring: { kind?: 'owner' | 'guest' } }>('/api/pair/code', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const kind = req.query.kind === 'guest' ? 'guest' : 'owner';
    const code = ctx.auth.createCode(kind);
    const urls = ctx.hub.s.system.urls;
    const base = (kind === 'owner' ? urls.tailscale ?? urls.lan : urls.lan ?? urls.tailscale) ?? `http://localhost:${ctx.config.get().network.port}`;
    const url = `${base}/?${kind === 'guest' ? 'guest' : 'pair'}=${encodeURIComponent(code.code)}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#eceef2', light: '#00000000' } });
    return { code: code.code, role: kind, url, svg, expiresAt: code.expiresAt };
  });

  app.get('/api/devices', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { devices: ctx.auth.list(), connected: ws.clientList() };
  });

  app.delete<{ Params: { id: string } }>('/api/devices/:id', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.auth.revoke(req.params.id);
    ws.disconnectDevice(req.params.id);
    return { ok: true };
  });

  app.post('/api/devices/revoke-guests', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const n = ctx.auth.revokeGuests();
    ws.disconnectRole('guest');
    return { revoked: n };
  });

  // ───── Config ─────
  const redactSecrets = (s: Secrets) => ({
    spotify: !!s.spotify,
    stremio: s.stremio ? { email: s.stremio.email } : null,
    twitch: !!s.twitch,
    steamgriddbKey: !!s.steamgriddbKey,
    tmdbKey: !!s.tmdbKey,
    encrypted: ctx.secrets.isEncrypted,
  });

  app.get('/api/config', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { config: ctx.config.get(), secrets: redactSecrets(ctx.secrets.get()), dataDir: dirs.data, dev: DEV };
  });

  app.put<{ Body: Config }>('/api/config', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const next = req.body;
    if (!next || typeof next !== 'object' || !next.mdc || !next.network) return reply.code(400).send({ error: 'Invalid config' });
    next.accent = normalizeHex(next.accent) ?? ctx.config.get().accent;
    ctx.config.set(next);
    ctx.hub.update((s) => {
      s.ui.accent = next.accent;
      s.system.name = next.name;
      s.ui.nowPlayingAutoOpen = next.ui.nowPlayingAutoOpen;
      s.ui.musicVideoDefault = next.ui.musicVideoDefault;
      s.ui.musicVideoDim = next.ui.musicVideoDim;
      s.ui.musicVideoArt = next.ui.musicVideoArt;
      s.ui.musicVideoFull = next.ui.musicVideoFull;
      s.ui.controllerHints = next.ui.controllerHints;
      s.system.pcWhenTvOff = next.power.pcWhenTvOff;
      s.system.measuredWakeSec = next.power.measuredWakeSec;
      s.controller.globalHome = next.controller.globalHome;
      s.audio.gameAudio = next.audio.gameAudio;
    });
    ctx.system.refreshUrls();
    ctx.backups.create('save');
    return { ok: true };
  });

  app.put<{ Body: Partial<Record<'steamgriddbKey' | 'tmdbKey', string | null>> }>('/api/secrets', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.secrets.update((s) => {
      for (const k of ['steamgriddbKey', 'tmdbKey'] as const) {
        if (k in req.body) {
          const v = req.body[k];
          if (v) s[k] = String(v).trim();
          else delete s[k];
        }
      }
    });
    ctx.hub.update((s) => {
      s.integrations.steamgriddb = ctx.secrets.get().steamgriddbKey ? 'connected' : 'unconfigured';
      s.integrations.tmdb = ctx.secrets.get().tmdbKey ? 'connected' : 'unconfigured';
    });
    if (ctx.secrets.get().steamgriddbKey) ctx.gaming.queueMissingArt(); // covers for the game library right away
    return { ok: true };
  });

  // ───── Apps & art ─────
  app.get('/api/apps', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return {
      apps: ctx.apps.entries().map((a) => ({ ...a, resolved: ctx.apps.executable(a), hero: ctx.apps.hero(a.id), art: ctx.art.artFor(a.id) })),
    };
  });

  app.put<{ Body: { apps: AppEntry[] } }>('/api/apps', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const list = req.body?.apps;
    if (!Array.isArray(list) || list.some((a) => !a.id || !a.name || !a.type)) return reply.code(400).send({ error: 'Invalid app list' });
    ctx.appsStore.set(list.map((a, i) => ({ ...a, order: i })));
    ctx.backups.create('save');
    return { ok: true };
  });

  app.post<{ Body: { name?: string; url: string } }>('/api/apps/shortcut', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return ctx.apps.addShortcut(String(req.body?.name ?? ''), String(req.body?.url ?? ''));
  });

  app.get<{ Querystring: { q: string } }>('/api/art/search', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { games: await ctx.art.search(req.query.q) };
  });

  app.get<{ Querystring: { gameId: string; kind: ArtKind } }>('/api/art/assets', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { assets: await ctx.art.assets(Number(req.query.gameId), req.query.kind ?? 'hero') };
  });

  app.post<{ Params: { appId: string }; Body: { url: string; kind: ArtKind } }>('/api/art/:appId/pick', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return ctx.art.pick(req.params.appId, req.body.kind ?? 'hero', req.body.url);
  });

  app.post<{ Params: { appId: string }; Querystring: { kind?: ArtKind } }>('/api/art/:appId/upload', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'No file' });
    return ctx.art.process(req.params.appId, req.query.kind ?? 'hero', await file.toBuffer(), `upload:${file.filename}`);
  });

  app.delete<{ Params: { appId: string }; Querystring: { kind?: ArtKind } }>('/api/art/:appId', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.art.clear(req.params.appId, req.query.kind);
    return { ok: true };
  });

  // ───── Gaming PC (companion) ─────
  /** The companion's installer exchanges the code shown in Advanced Settings for its token. */
  app.post<{ Body: { code?: string; name?: string; hostname?: string } }>('/api/companion/pair', async (req, reply) => {
    const res = ctx.gaming.redeem(String(req.body?.code ?? ''), String(req.body?.name ?? ''), String(req.body?.hostname ?? ''));
    if (!res) return reply.code(403).send({ error: 'Code invalid or expired: get a new one in Advanced Settings → Gaming' });
    return { token: res.token, tvName: ctx.hub.s.system.name };
  });

  /** The companion and its install scripts, for the gaming PC (public: nothing secret in them). */
  const COMPANION_FILES: Record<string, string> = {
    'tvos-companion.mjs': 'text/javascript; charset=utf-8',
    'install.ps1': 'text/plain; charset=utf-8',
    'Install TV OS companion.cmd': 'text/plain; charset=utf-8',
  };
  app.get<{ Params: { file: string } }>('/companion/:file', async (req, reply) => {
    const name = req.params.file;
    const type = COMPANION_FILES[name];
    const file = path.join(dirs.web.companion, name);
    if (!type) return reply.code(404).send({ error: 'Not found' });
    if (!fs.existsSync(file)) return reply.code(404).type('text/plain').send('The companion has not been built on the TV PC: run npm run build:companion there.');
    reply.type(type).header('Cache-Control', 'no-cache');
    if (name.endsWith('.mjs')) return reply.send(fs.createReadStream(file));
    // The installer learns the TV's address from the address it was fetched from.
    return fs.readFileSync(file, 'utf8').replace(/__TVOS_URL__/g, `${req.protocol}://${req.headers.host ?? `localhost:${ctx.config.get().network.port}`}`);
  });

  app.get('/api/gaming', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const f = ctx.gamingStore.get();
    const host = f.host ? { ...f.host, tokenHash: undefined } : null;
    return { host, online: ctx.gaming.online, local: ctx.gaming.isLocal, scannedAt: f.scannedAt, scanErrors: f.scanErrors, games: ctx.gaming.list() };
  });

  app.post('/api/gaming/pair-code', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const urls = ctx.hub.s.system.urls;
    return { ...ctx.gaming.createCode(), tvUrl: urls.lan ?? `http://localhost:${ctx.config.get().network.port}` };
  });

  app.delete('/api/gaming/host', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.gaming.unpair();
    return { ok: true };
  });

  app.post('/api/gaming/rescan', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { count: await ctx.gaming.rescan() };
  });

  app.post('/api/gaming/wake', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.gaming.wake();
    return { ok: true };
  });

  app.get<{ Querystring: { path?: string } }>('/api/gaming/browse', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return ctx.gaming.browse(String(req.query.path ?? ''));
  });

  app.post<{ Body: { name: string; exe: string; args?: string; cwd?: string } }>('/api/gaming/games', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return ctx.gaming.addManual(req.body ?? { name: '', exe: '' });
  });

  app.put<{ Params: { id: string }; Body: GameEdit }>('/api/gaming/games/:id', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.gaming.setEdit(req.params.id, req.body ?? {});
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/gaming/games/:id', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.gaming.removeManual(req.params.id);
    return { ok: true };
  });

  /** Art chooser (TV, phone, Advanced Settings): SteamGridDB matches and one kind of images. */
  app.get<{ Params: { id: string }; Querystring: { kind?: GameArtKind; sgdb?: string; page?: string } }>('/api/gaming/games/:id/art-options', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const kind = (['cover', 'hero', 'logo'] as const).find((k) => k === req.query.kind) ?? 'cover';
    return ctx.gaming.artOptions(req.params.id, kind, req.query.sgdb ? Number(req.query.sgdb) : undefined, Number(req.query.page ?? 0) || 0);
  });

  app.post<{ Params: { id: string }; Body: { kind?: GameArtKind; url: string; sgdbId?: number } }>('/api/gaming/games/:id/art-pick', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const kind = (['cover', 'hero', 'logo'] as const).find((k) => k === req.body?.kind) ?? 'cover';
    await ctx.gaming.pickArt(req.params.id, kind, String(req.body?.url ?? ''), req.body?.sgdbId ? Number(req.body.sgdbId) : undefined);
    return { ok: true };
  });

  /** Look up art again on SteamGridDB (replacing hero, cover and logo). */
  app.post<{ Params: { id: string } }>('/api/gaming/games/:id/art', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    if (!ctx.art.hasKey()) return reply.code(400).send({ error: 'Add a SteamGridDB API key in Integrations first' });
    ctx.gaming.fetchArt(req.params.id, true);
    return { ok: true };
  });

  // ───── Presets ─────
  app.get('/api/presets', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { presets: ctx.presetsStore.get(), live: ctx.panel.picture, active: ctx.hub.s.picture.preset };
  });

  app.put<{ Body: { presets: Preset[] } }>('/api/presets', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const list = req.body?.presets;
    if (!Array.isArray(list) || !list.some((p) => p.input === 'game')) return reply.code(400).send({ error: 'Preset list must keep the Game preset' });
    ctx.presetsStore.set(list);
    ctx.backups.create('save');
    await ctx.panel.endPreview().catch(() => undefined);
    return { ok: true };
  });

  app.post<{ Body: { presetId: string; panel: PanelPicture } }>('/api/presets/preview', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.panel.previewPicture(req.body.presetId, req.body.panel);
    return { ok: true };
  });

  app.post('/api/presets/revert', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.panel.endPreview();
    return { ok: true };
  });

  app.post('/api/presets/reset-defaults', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.presetsStore.set(DEFAULT_PRESETS);
    return { ok: true };
  });

  // ───── Night light ─────
  app.get('/api/night', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { night: ctx.nightStore.get(), window: ctx.hub.s.night.window };
  });

  app.put<{ Body: NightConfig }>('/api/night', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.nightStore.set({ ...ctx.nightStore.get(), ...req.body });
    return { ok: true };
  });

  // ───── Panel / MDC diagnostics ─────
  app.post('/api/mdc/test', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return ctx.panel.testConnection();
  });

  app.post<{ Body: { cmd: number; data?: number[] } }>('/api/mdc/raw', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return ctx.panel.raw(Number(req.body.cmd), (req.body.data ?? []).map(Number));
  });

  app.get('/api/mdc/mock', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { mock: ctx.panel.mockState() };
  });

  // ───── Audio ─────
  app.put<{ Body: { speakerset: string | null; tv: string | null } }>('/api/audio/mapping', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.audio.setMapping(req.body.speakerset ?? null, req.body.tv ?? null);
    await ctx.audio.refresh();
    return { ok: true };
  });

  // ───── Integrations ─────
  app.get('/api/spotify/login', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return reply.redirect(ctx.spotify.loginUrl());
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>('/api/spotify/callback', async (req, reply) => {
    reply.type('text/html');
    if (req.query.error || !req.query.code || !req.query.state) return page('Spotify', `Login cancelled: ${req.query.error ?? 'no code'}`);
    try {
      await ctx.spotify.callback(req.query.code, req.query.state);
      return page('Spotify connected', 'You can close this tab.');
    } catch (e) {
      return page('Spotify', `Login failed: ${errMsg(e)}`);
    }
  });

  app.post('/api/spotify/logout', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.spotify.logout();
    return { ok: true };
  });

  app.post<{ Body: { email: string; password: string } }>('/api/stremio/login', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.stremio.login(String(req.body.email), String(req.body.password));
    return { ok: true };
  });

  app.post('/api/stremio/logout', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.stremio.logout();
    return { ok: true };
  });

  app.post('/api/stremio/refresh', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.stremio.refresh();
    return { ok: true };
  });

  app.post('/api/twitch/login', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return ctx.twitch.startDeviceLogin();
  });

  app.post('/api/twitch/logout', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.twitch.logout();
    return { ok: true };
  });

  // ───── Media (NAS) ─────
  app.get<{ Params: { kind: MediaKind } }>('/api/media/:kind/roots', async (req, reply) => {
    if (!guard('guest', req, reply)) return;
    return { roots: ctx.media.roots(req.params.kind).map((r, i) => ({ index: i, name: r.name })) };
  });

  app.get<{ Params: { kind: MediaKind }; Querystring: { root?: string; path?: string } }>('/api/media/:kind/list', async (req, reply) => {
    if (!guard('guest', req, reply)) return;
    return ctx.media.list(req.params.kind, Number(req.query.root ?? 0), String(req.query.path ?? ''));
  });

  app.get<{ Params: { kind: MediaKind }; Querystring: { root?: string; path: string; w?: string } }>('/media/:kind/thumb', async (req, reply) => {
    if (!guard('guest', req, reply)) return;
    const file = await ctx.media.thumb(req.params.kind, Number(req.query.root ?? 0), req.query.path, Number(req.query.w ?? 480));
    reply.header('Cache-Control', 'private, max-age=86400');
    reply.type('image/jpeg');
    return reply.send(fs.createReadStream(file));
  });

  app.post<{ Params: { kind: MediaKind }; Body: { root: number; path: string } }>('/api/media/:kind/play', async (req, reply) => {
    if (!guard('guest', req, reply)) return;
    await ctx.media.playVideo(req.params.kind, Number(req.body.root), String(req.body.path));
    return { ok: true };
  });

  // ───── Drop to TV ─────
  app.post('/api/drop', async (req, reply) => {
    if (!guard('guest', req, reply)) return;
    if (req.isMultipart()) {
      const results: string[] = [];
      let text = '';
      for await (const part of req.parts()) {
        if (part.type === 'file') results.push(await ctx.drop.file(part.filename, await part.toBuffer(), part.mimetype));
        else text += ` ${String(part.value ?? '')}`;
      }
      if (!results.length && text.trim()) results.push(ctx.drop.link(text));
      if (!results.length) return reply.code(400).send({ error: 'Nothing to drop' });
      return { ok: true, results };
    }
    const body = (req.body ?? {}) as { url?: string; text?: string; title?: string };
    return { ok: true, results: [ctx.drop.link(`${body.url ?? ''} ${body.text ?? ''}`)] };
  });

  app.get<{ Params: { file: string } }>('/drops/:file', async (req, reply) => {
    if (!guard('guest', req, reply)) return;
    const file = path.join(dirs.drops, path.basename(req.params.file));
    if (!fs.existsSync(file)) return reply.code(404).send();
    const ext = path.extname(file).toLowerCase();
    reply.type(ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg');
    return reply.send(fs.createReadStream(file));
  });

  // ───── Backups, logs, alerts, system ─────
  app.get('/api/backups', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { backups: ctx.backups.list() };
  });

  app.post('/api/backups', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return ctx.backups.create('manual');
  });

  app.post<{ Params: { id: string } }>('/api/backups/:id/restore', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.backups.restore(req.params.id);
    return { ok: true };
  });

  app.get('/api/backups/export', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    reply.header('Content-Disposition', `attachment; filename="tvos-config-${new Date().toISOString().slice(0, 10)}.json"`);
    return ctx.backups.exportBundle();
  });

  app.post<{ Body: ExportBundle }>('/api/backups/import', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { imported: ctx.backups.importBundle(req.body) };
  });

  app.get<{ Querystring: { since?: string; level?: Level; mod?: string } }>('/api/logs', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const since = Number(req.query.since ?? 0);
    const order = { debug: 10, info: 20, warn: 30, error: 40 };
    const min = order[req.query.level ?? 'debug'] ?? 10;
    const entries = logSink.ring.filter((e) => e.seq > since && order[e.level] >= min && (!req.query.mod || e.mod === req.query.mod));
    return { entries: entries.slice(-500), modules: [...new Set(logSink.ring.map((e) => e.mod))].sort() };
  });

  app.post('/api/alerts/clear', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.health.clearResolved();
    return { ok: true };
  });

  app.post('/api/system/restart', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.system.restart('requested from settings', 15);
    return { ok: true, inSeconds: 15 };
  });

  // Screenshot of the TV launcher window (diagnostics over TeamViewer / Tailscale).
  const captureFile = path.join(dirs.data, 'captures', 'tv.jpg');
  app.post('/api/tv/capture', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const before = fs.existsSync(captureFile) ? fs.statSync(captureFile).mtimeMs : 0;
    ctx.shell.send({ cmd: 'capture' });
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 200));
      if (fs.existsSync(captureFile) && fs.statSync(captureFile).mtimeMs > before) return { ok: true, url: `/api/tv/capture.jpg?t=${Date.now()}` };
    }
    return reply.code(504).send({ error: 'The TV shell did not answer (is the Electron window running?)' });
  });

  /** Music-video clips, downloaded by the agent; served while they are still downloading. Public like /art. */
  app.get<{ Params: { file: string } }>('/musicvideo/:file', async (req, reply) => {
    const clip = /^[\w-]{11}\.(webm|mp4)$/.test(req.params.file) ? ctx.musicVideo.cache.byFile(req.params.file) : null;
    if (!clip) return reply.code(404).send({ error: 'Not in the clip cache' });
    return ctx.musicVideo.cache.serve(clip, req.headers.range, reply);
  });

  /** Reloads the TV screen (the launcher page) without restarting anything else. */
  app.post('/api/tv/reload', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    if (!ctx.shell.connected) return reply.code(409).send({ error: 'The TV shell is not connected' });
    ctx.shell.send({ cmd: 'reload' });
    return { ok: true };
  });

  app.get('/api/tv/capture.jpg', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    if (!fs.existsSync(captureFile)) return reply.code(404).send();
    reply.type('image/jpeg');
    reply.header('Cache-Control', 'no-store');
    return reply.send(fs.createReadStream(captureFile));
  });

  app.post('/api/system/restart-cancel', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.system.cancelRestart();
    return { ok: true };
  });

  // ───── Decor Studio / ambient (§5.14, §5.15) ─────
  app.get('/api/decor', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    await ctx.decor.syncEngine(); // fresh Wallpaper Engine subscriptions whenever Decor Studio opens
    const c = ctx.decor.context();
    return {
      config: ctx.decorStore.get(),
      wallpapers: ctx.decor.library.all(),
      builtinHolidays: BUILTIN_HOLIDAYS,
      context: { weather: c.weather, season: c.season, sun: c.sun, holidays: c.holidays },
      suggested: ctx.hub.s.decor.suggested,
    };
  });

  app.put<{ Body: DecorConfig }>('/api/decor', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const next = req.body;
    if (!next || !Array.isArray(next.scenes) || !Array.isArray(next.playlists) || !Array.isArray(next.rules)) return reply.code(400).send({ error: 'Invalid decor config' });
    ctx.decorStore.set(next);
    ctx.backups.create('save');
    return { ok: true };
  });

  app.get('/api/decor/wallpaper-engine', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    return { candidates: ctx.decor.library.scanWallpaperEngine(ctx.decorStore.get().wallpaperEngineDir) };
  });

  app.get<{ Querystring: { path: string } }>('/api/decor/we-preview', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const file = ctx.decor.library.previewFile(String(req.query.path ?? ''));
    if (!file) return reply.code(404).send();
    const ext = path.extname(file).toLowerCase();
    reply.type(ext === '.gif' ? 'image/gif' : ext === '.png' ? 'image/png' : 'image/jpeg');
    reply.header('Cache-Control', 'private, max-age=3600');
    return reply.send(fs.createReadStream(file));
  });

  app.post<{ Body: { paths: string[] } }>('/api/decor/wallpaper-engine/import', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const done = await ctx.decor.library.importWallpaperEngine(Array.isArray(req.body?.paths) ? req.body.paths : [], ctx.decorStore.get().wallpaperEngineDir);
    ctx.decor.publish();
    return { imported: done };
  });

  app.post('/api/decor/wallpapers/upload', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    let name = '';
    let added = null;
    for await (const part of req.parts()) {
      if (part.type === 'field' && part.fieldname === 'name') name = String(part.value ?? '');
      else if (part.type === 'file') added = await ctx.decor.library.addUpload(name, part.filename, await part.toBuffer(), part.mimetype);
    }
    if (!added) return reply.code(400).send({ error: 'No file' });
    ctx.decor.publish();
    return added;
  });

  app.post<{ Body: { name?: string; url: string } }>('/api/decor/wallpapers/url', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const w = ctx.decor.library.addUrl(String(req.body?.name ?? ''), String(req.body?.url ?? ''));
    ctx.decor.publish();
    return w;
  });

  app.post<{ Body: { name?: string; root: number; path: string } }>('/api/decor/wallpapers/folder', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const w = ctx.decor.library.addFolder(String(req.body?.name ?? ''), Number(req.body?.root ?? 0), String(req.body?.path ?? ''));
    ctx.decor.publish();
    return w;
  });

  app.patch<{ Params: { id: string }; Body: { name: string } }>('/api/decor/wallpapers/:id', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    const w = ctx.decor.library.rename(req.params.id, String(req.body?.name ?? ''));
    ctx.decor.publish();
    return w;
  });

  app.delete<{ Params: { id: string } }>('/api/decor/wallpapers/:id', async (req, reply) => {
    if (!guard('owner', req, reply)) return;
    ctx.decor.library.remove(req.params.id);
    ctx.decor.publish();
    return { ok: true };
  });

  // ───── Static apps ─────
  const missing = (name: string) =>
    page('Not built yet', `The ${name} app has not been built. Run <code>npm run build:web</code> (or <code>npm run dev</code>) in the project folder.`);

  const staticDir = async (root: string, prefix: string, name: string) => {
    if (fs.existsSync(root)) {
      await app.register(fastifyStatic, {
        root,
        prefix,
        decorateReply: prefix === '/',
        index: ['index.html'],
        cacheControl: false,
        setHeaders: (res, file) => {
          const fresh = file.endsWith('.html') || file.endsWith('sw.js') || file.endsWith('.webmanifest');
          res.header('Cache-Control', fresh ? 'no-cache' : 'public, max-age=31536000, immutable');
        },
      });
    } else {
      app.get(prefix === '/' ? '/' : `${prefix}*`, async (_req, reply) => reply.type('text/html').send(missing(name)));
    }
  };

  await staticDir(dirs.web.phone, '/', 'phone');
  await staticDir(dirs.web.tv, '/tv/', 'TV');
  await staticDir(dirs.web.admin, '/admin/', 'Advanced Settings');
  app.get('/tv', async (_req, reply) => reply.redirect('/tv/'));
  app.get('/admin', async (_req, reply) => reply.redirect('/admin/'));
  await app.register(fastifyStatic, { root: dirs.art, prefix: '/art/', decorateReply: false, cacheControl: false, setHeaders: (res) => res.header('Cache-Control', 'public, max-age=604800') });
  // Wallpapers (videos stream with range requests; web wallpapers run sandboxed in an iframe on the TV).
  await app.register(fastifyStatic, { root: dirs.wallpapers, prefix: '/wallpapers/', decorateReply: false, cacheControl: false, setHeaders: (res) => res.header('Cache-Control', 'public, max-age=86400') });

  // WebSocket upgrades
  app.server.on('upgrade', (req, socket, head) => {
    const p = (req.url ?? '').split('?')[0];
    if (p === '/ws') ws.handleUpgrade(req, socket, head);
    else if (p === '/ws/audio') ctx.mirror.handleUpgrade(req, socket, head); // "Listen on phone"
    else if (p === '/ws/companion') ctx.gaming.handleUpgrade(req, socket, head); // the gaming PC
    else socket.destroy();
  });

  return app;
}

function page(title: string, body: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#08090b;color:#eceef2;font:16px system-ui,sans-serif">
<div style="max-width:520px;padding:24px"><h1 style="font-weight:600;letter-spacing:-0.02em">${title}</h1><p style="color:rgba(236,238,242,.7);line-height:1.5">${body}</p></div>`;
}
