// YouTube recommendations for the Media tab. YouTube has no API for someone's home feed,
// so yt-dlp reads it (":ytrec") with the YouTube sign-in of a browser the owner picks in
// Advanced Settings → Integrations. Off until one is picked: it uses that browser's login.
// Firefox works best; Chrome and Edge have locked their cookies away from other programs
// since 2024. Playing a video opens it in the YouTube TV window, like a dropped link.

import { execFile } from 'node:child_process';
import { featureOn, type YouTubeItem } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';

const log = createLog('youtube-feed');

export const FEED_BROWSERS = ['firefox', 'edge', 'chrome', 'brave', 'opera', 'vivaldi', 'chromium'] as const;

interface YtEntry {
  id?: string;
  url?: string;
  title?: string;
  channel?: string;
  uploader?: string;
  duration?: number | null;
  view_count?: number | null;
}

/** yt-dlp's flat playlist JSON → videos (no Shorts, no duplicates). */
export function parseYtFeed(json: unknown): YouTubeItem[] {
  const entries = ((json as { entries?: YtEntry[] } | null)?.entries ?? []).filter(Boolean);
  const out: YouTubeItem[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const id = String(e.id ?? '');
    if (!/^[\w-]{11}$/.test(id) || seen.has(id) || /\/shorts\//.test(e.url ?? '')) continue;
    seen.add(id);
    out.push({
      id,
      title: String(e.title ?? '').trim() || 'YouTube video',
      channel: String(e.channel ?? e.uploader ?? '').trim(),
      durationSec: typeof e.duration === 'number' ? Math.round(e.duration) : null,
      views: typeof e.view_count === 'number' ? e.view_count : null,
      thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    });
  }
  return out;
}

/** yt-dlp's complaint, in a line the TV can show. */
export function feedError(output: string, browser: string): string {
  if (/could not (find|copy|decrypt)|failed to (decrypt|read)|cookie.*(database|locked)|DPAPI|app.?bound/i.test(output))
    return `Can't read ${browser}'s YouTube sign-in (Chrome and Edge lock it away; Firefox works). Pick another browser in Advanced Settings.`;
  if (/sign in|log ?in|authenticat|cookies are no longer valid/i.test(output)) return `Not signed in to YouTube in ${browser}. Sign in there once, then refresh.`;
  const line = output.split(/\r?\n/).find((l) => /ERROR/.test(l));
  return line ? line.replace(/^.*?ERROR:\s*/, '').slice(0, 160) : 'yt-dlp could not read the feed';
}

export class YouTubeFeedService {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private ctx: Ctx) {}

  private browser(): string {
    return this.ctx.config.get().integrations.youtube.recommendFrom;
  }

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 30 * 60_000);
    // A new browser, or YouTube switched on or off in Advanced Settings → Features.
    const key = () => `${this.browser()}|${featureOn(this.ctx.config.get().features, 'youtube')}`;
    let last = key();
    this.ctx.config.on('change', () => {
      if (key() === last) return;
      last = key();
      void this.refresh();
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    const browser = this.browser();
    // Off when YouTube is switched off (Advanced Settings → Features) or no browser is chosen.
    if (!featureOn(this.ctx.config.get().features, 'youtube') || !browser || !(FEED_BROWSERS as readonly string[]).includes(browser)) {
      this.ctx.hub.update((s) => {
        s.feeds.youtube = { status: 'off', error: null, items: [], updatedAt: null };
      });
      return;
    }
    const exe = this.ctx.musicVideo.exe();
    if (!exe) {
      this.set({ status: 'error', error: 'yt-dlp is not installed (winget install yt-dlp.yt-dlp)' });
      return;
    }
    if (this.busy) return;
    this.busy = true;
    if (!this.ctx.hub.s.feeds.youtube.items.length) this.set({ status: 'loading', error: null });
    try {
      const out = await new Promise<{ stdout: string; stderr: string }>((resolve) =>
        execFile(
          exe,
          ['--cookies-from-browser', browser, '--flat-playlist', '--playlist-end', '48', '-J', '--no-warnings', ':ytrec'],
          { windowsHide: true, timeout: 120_000, maxBuffer: 32 * 1024 * 1024 },
          (_err, stdout, stderr) => resolve({ stdout: String(stdout), stderr: String(stderr) }),
        ),
      );
      let items: YouTubeItem[] = [];
      try {
        items = parseYtFeed(JSON.parse(out.stdout));
      } catch {
        items = [];
      }
      if (!items.length) throw new Error(feedError(out.stderr || out.stdout, browser));
      this.ctx.hub.update((s) => {
        s.feeds.youtube = { status: 'ok', error: null, items, updatedAt: Date.now() };
      });
      log.info('YouTube recommendations', { browser, count: items.length });
    } catch (e) {
      log.warn('YouTube recommendations failed', { browser, error: errMsg(e) });
      // Keep the last good list; just say what went wrong.
      this.set({ status: this.ctx.hub.s.feeds.youtube.items.length ? 'ok' : 'error', error: errMsg(e) });
    } finally {
      this.busy = false;
    }
  }

  private set(change: { status: 'loading' | 'ok' | 'error'; error: string | null }): void {
    this.ctx.hub.update((s) => {
      s.feeds.youtube = { ...s.feeds.youtube, ...change };
    });
  }
}
