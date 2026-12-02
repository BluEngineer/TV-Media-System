// Twitch (§5.10): followed live channels via Helix. Auth uses the OAuth device
// code flow (public client, no secret): the settings show a code to enter at
// twitch.tv/activate. Playback is the official embed player in the TV shell.

import { featureOn, type TwitchStream } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';

const log = createLog('twitch');
const SCOPES = 'user:read:follows';

const MOCK: TwitchStream[] = [
  { userLogin: 'lofigirl', userName: 'LofiGirl', title: 'lofi hip hop radio - beats to relax/study to', game: 'Music', viewers: 21450, thumbnail: '', startedAt: new Date(Date.now() - 9 * 3600_000).toISOString() },
  { userLogin: 'nasa', userName: 'NASA', title: 'Live views from the International Space Station', game: 'Science & Technology', viewers: 8120, thumbnail: '', startedAt: new Date(Date.now() - 2 * 3600_000).toISOString() },
  { userLogin: 'gamesdonequick', userName: 'GamesDoneQuick', title: 'Speedrun marathon — any% glitchless', game: 'Retro', viewers: 33012, thumbnail: '', startedAt: new Date(Date.now() - 5 * 3600_000).toISOString() },
];

export class TwitchService {
  private timer: NodeJS.Timeout | null = null;
  private devicePoll: NodeJS.Timeout | null = null;

  constructor(private ctx: Ctx) {}

  private cfg() {
    return this.ctx.config.get().integrations.twitch;
  }

  start(): void {
    this.setStatus();
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 60_000);
    let last = JSON.stringify(this.cfg());
    this.ctx.config.on('change', () => {
      const now = JSON.stringify(this.cfg());
      if (now === last) return;
      last = now;
      this.setStatus();
      void this.refresh();
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.devicePoll) clearTimeout(this.devicePoll);
  }

  private setStatus(): void {
    const cfg = this.cfg();
    const status = cfg.mock ? 'mock' : !cfg.clientId ? 'unconfigured' : this.ctx.secrets.get().twitch?.refreshToken ? 'connected' : 'disconnected';
    this.ctx.hub.update((s) => {
      s.integrations.twitch = status;
    });
  }

  /** Starts the device code flow; the UI shows userCode + verificationUri until it completes. */
  async startDeviceLogin(): Promise<{ userCode: string; verificationUri: string }> {
    const clientId = this.cfg().clientId;
    if (!clientId) throw new Error('Set the Twitch client ID first (Advanced Settings → Integrations)');
    const res = await fetch('https://id.twitch.tv/oauth2/device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, scopes: SCOPES }),
    });
    if (!res.ok) throw new Error(`Twitch: HTTP ${res.status}`);
    const j = (await res.json()) as { device_code: string; user_code: string; verification_uri: string; expires_in: number; interval: number };
    this.ctx.hub.update((s) => {
      s.integrations.deviceCode = { service: 'twitch', userCode: j.user_code, verificationUri: j.verification_uri, expiresAt: Date.now() + j.expires_in * 1000 };
      s.integrations.twitch = 'connecting';
    });
    const poll = async () => {
      try {
        const t = await fetch('https://id.twitch.tv/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: clientId, scopes: SCOPES, device_code: j.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }),
        });
        const tj = (await t.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; message?: string };
        if (tj.access_token) {
          await this.ctx.secrets.update((s) => {
            s.twitch = { accessToken: tj.access_token!, refreshToken: tj.refresh_token ?? '', expiresAt: Date.now() + (tj.expires_in ?? 3600) * 1000 };
          });
          this.ctx.hub.update((s) => {
            s.integrations.deviceCode = null;
          });
          log.info('Twitch connected');
          this.setStatus();
          await this.refresh();
          return;
        }
        if (tj.message && !/authorization_pending/i.test(tj.message)) throw new Error(tj.message);
        if (Date.now() < this.ctx.hub.s.integrations.deviceCode!.expiresAt) this.devicePoll = setTimeout(poll, j.interval * 1000);
      } catch (e) {
        log.warn('Twitch device login failed', { error: errMsg(e) });
        this.ctx.hub.update((s) => {
          s.integrations.deviceCode = null;
        });
        this.setStatus();
      }
    };
    this.devicePoll = setTimeout(poll, j.interval * 1000);
    return { userCode: j.user_code, verificationUri: j.verification_uri };
  }

  async logout(): Promise<void> {
    await this.ctx.secrets.update((s) => {
      delete s.twitch;
    });
    this.setStatus();
    this.ctx.hub.update((s) => {
      s.integrations.twitchLive = [];
    });
  }

  private async token(): Promise<string> {
    const sec = this.ctx.secrets.get().twitch;
    if (!sec) throw new Error('Twitch not connected');
    if (Date.now() < sec.expiresAt - 60_000) return sec.accessToken;
    const res = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.cfg().clientId, grant_type: 'refresh_token', refresh_token: sec.refreshToken }),
    });
    const j = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error('Twitch token refresh failed');
    await this.ctx.secrets.update((s) => {
      s.twitch = { ...sec, accessToken: j.access_token!, refreshToken: j.refresh_token ?? sec.refreshToken, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 };
    });
    return j.access_token;
  }

  private async helix<T>(pathname: string): Promise<T> {
    const res = await fetch(`https://api.twitch.tv/helix${pathname}`, {
      headers: { Authorization: `Bearer ${await this.token()}`, 'Client-Id': this.cfg().clientId },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Helix ${pathname}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async refresh(): Promise<void> {
    // Switched off in Advanced Settings → Features: don't ask Twitch anything.
    if (!featureOn(this.ctx.config.get().features, 'twitch')) {
      if (this.ctx.hub.s.integrations.twitchLive.length) this.ctx.hub.update((s) => void (s.integrations.twitchLive = []));
      return;
    }
    const status = this.ctx.hub.s.integrations.twitch;
    try {
      if (status === 'mock') {
        const live: TwitchStream[] = [];
        for (const [i, m] of MOCK.entries()) {
          const thumb = await this.ctx.art.synthImage('twitch-mock', m.userLogin, [['#7b4ee0', '#2e1a6e', '#c9a2ff'], ['#1d4a7a', '#0b1426', '#7fb2e5'], ['#8a2be2', '#1a0f2e', '#e05a9c']][i], 640, 360);
          live.push({ ...m, thumbnail: thumb });
        }
        this.ctx.hub.update((s) => {
          s.integrations.twitchLive = live;
        });
        return;
      }
      if (status !== 'connected') return;
      const sec = this.ctx.secrets.get().twitch!;
      let userId = sec.userId;
      if (!userId) {
        const me = await this.helix<{ data: { id: string }[] }>('/users');
        userId = me.data[0]?.id;
        await this.ctx.secrets.update((s) => {
          if (s.twitch) s.twitch.userId = userId;
        });
      }
      const streams = await this.helix<{ data: { user_login: string; user_name: string; title: string; game_name: string; viewer_count: number; thumbnail_url: string; started_at: string }[] }>(
        `/streams/followed?user_id=${userId}&first=40`,
      );
      this.ctx.hub.update((s) => {
        s.integrations.twitchLive = streams.data.map((d) => ({
          userLogin: d.user_login,
          userName: d.user_name,
          title: d.title,
          game: d.game_name,
          viewers: d.viewer_count,
          thumbnail: d.thumbnail_url.replace('{width}', '640').replace('{height}', '360'),
          startedAt: d.started_at,
        }));
      });
    } catch (e) {
      log.warn('Twitch refresh failed', { error: errMsg(e) });
    }
  }
}
