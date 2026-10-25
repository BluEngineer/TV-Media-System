<script lang="ts">
  // Integrations: Spotify, Stremio, Twitch, SteamGridDB, TMDB, YouTube, yt-dlp, mpv.
  import type { IntegrationStatus, TvState } from '@tvos/shared';
  import { admin } from '../lib/ctx';

  interface Props {
    config: any;
    s: TvState;
    secrets: any;
    reloadSecrets: () => Promise<void>;
  }

  let { config = $bindable(), s, secrets, reloadSecrets }: Props = $props();
  const { client, toast, save } = admin();

  let sgdbKey = $state('');
  let tmdbKey = $state('');
  let stremioEmail = $state('');
  let stremioPassword = $state('');
  let busy = $state(false);

  function pill(st: IntegrationStatus | string): string {
    return st === 'connected' || st === 'ok' ? 'ok' : st === 'mock' ? '' : st === 'error' || st === 'missing' ? 'err' : 'warn';
  }

  async function saveKey(which: 'steamgriddbKey' | 'tmdbKey', value: string | null): Promise<void> {
    try {
      await client.api('/api/secrets', { method: 'PUT', json: { [which]: value } });
      toast(value ? 'Key saved (encrypted)' : 'Key removed');
      sgdbKey = '';
      tmdbKey = '';
      await reloadSecrets();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async function call(path: string, json?: unknown, okText = 'Done'): Promise<void> {
    busy = true;
    try {
      await client.api(path, { method: 'POST', json });
      toast(okText);
      await reloadSecrets();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      busy = false;
    }
  }

  async function stremioLogin(e: Event): Promise<void> {
    e.preventDefault();
    await call('/api/stremio/login', { email: stremioEmail, password: stremioPassword }, 'Stremio connected');
    stremioPassword = '';
  }

  async function spotifyLogin(): Promise<void> {
    // The login needs the client ID saved and the fake tracks off: one click does both.
    // The redirect comes back to /api/spotify/callback.
    config.integrations.spotify.mock = false;
    await save();
    window.open('/api/spotify/login', '_blank', 'noopener');
  }

  const ytdlpOk = $derived(s.integrations.ytdlp);
</script>

<div class="section">
  <h1>Integrations</h1>
  <p class="hint">API keys and tokens are stored encrypted with Windows DPAPI ({secrets?.encrypted ? 'active' : 'not available, stored in a plain file'}). Client IDs and options are saved with the main Save button.</p>

  <div class="panel">
    <div class="panel-head"><h2>Spotify</h2><span class="pill {pill(s.integrations.spotify)}">{s.integrations.spotify}</span></div>
    <div class="form">
      <span class="k">Sample data</span>
      <label class="row"><input type="checkbox" bind:checked={config.integrations.spotify.mock} /> Use fake tracks (development)</label>
      <label for="sp-id">Client ID</label>
      <input id="sp-id" class="w-l mono" bind:value={config.integrations.spotify.clientId} placeholder="from developer.spotify.com/dashboard" />
      <label for="sp-red">Redirect URI</label>
      <input id="sp-red" class="w-l mono" bind:value={config.integrations.spotify.redirectUri} />
      <p class="hint">Add exactly this URI to the Spotify app. Spotify only allows http for 127.0.0.1, so log in from the TV's own Advanced Settings window, or use your https://…ts.net Tailscale URL.</p>
      <label for="sp-dev">Connect device name</label>
      <input id="sp-dev" class="w-m" bind:value={config.integrations.spotify.deviceName} placeholder="defaults to this PC's name" />
      <span class="k">Connect target</span>
      <label class="row"><input type="checkbox" bind:checked={config.integrations.spotify.keepDesktopRunning} /> Keep the Spotify desktop app running (minimised) so the TV is always in Spotify's device list</label>
      <span class="k">On this TV</span>
      <span>{s.integrations.spotifyDeviceHere ? 'Visible as a Connect device' : 'Not seen in your Spotify devices yet'}</span>
      <span class="k">Account</span>
      <div class="row">
        {#if secrets?.spotify}
          <span class="pill ok">linked</span>
          {#if s.feeds.spotify.status === 'needs-login'}
            <button class="abtn primary" onclick={spotifyLogin}>Sign in again…</button>
            <span class="muted">for the Media tab's playlists, top tracks and recently played (new permissions)</span>
          {/if}
          <button class="abtn" onclick={() => call('/api/spotify/logout', undefined, 'Spotify disconnected')}>Disconnect</button>
        {:else}
          <button class="abtn primary" disabled={!config.integrations.spotify.clientId?.trim()} onclick={spotifyLogin}>Connect Spotify…</button>
          <span class="muted">
            {#if !config.integrations.spotify.clientId?.trim()}Enter the client ID first.
            {:else if config.integrations.spotify.mock}Turns off the fake tracks, saves, then opens the Spotify login.
            {:else}Saves, then opens the Spotify login.{/if}
          </span>
        {/if}
      </div>
    </div>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>Stremio</h2><span class="pill {pill(s.integrations.stremio)}">{s.integrations.stremio}</span></div>
    <div class="form">
      <span class="k">Sample data</span>
      <label class="row"><input type="checkbox" bind:checked={config.integrations.stremio.mock} /> Use sample Continue Watching (development)</label>
      <span class="k">Account</span>
      {#if secrets?.stremio}
        <div class="row">
          <span>{secrets.stremio.email}</span>
          <button class="abtn" onclick={() => call('/api/stremio/refresh', undefined, 'Library refreshed')}>Refresh now</button>
          <button class="abtn" onclick={() => call('/api/stremio/logout', undefined, 'Stremio disconnected')}>Disconnect</button>
        </div>
      {:else}
        <form class="row" onsubmit={stremioLogin}>
          <input type="text" class="w-m" bind:value={stremioEmail} placeholder="Email" autocomplete="username" />
          <input type="password" class="w-m" bind:value={stremioPassword} placeholder="Password" autocomplete="current-password" />
          <button class="abtn primary" disabled={busy || !stremioEmail || !stremioPassword}>Log in</button>
        </form>
        <p class="hint">Only the session key is kept; the password is never stored.</p>
      {/if}
    </div>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>Twitch</h2><span class="pill {pill(s.integrations.twitch)}">{s.integrations.twitch}</span></div>
    <div class="form">
      <span class="k">Sample data</span>
      <label class="row"><input type="checkbox" bind:checked={config.integrations.twitch.mock} /> Use fake live channels (development)</label>
      <label for="tw-id">Client ID</label>
      <input id="tw-id" class="w-l mono" bind:value={config.integrations.twitch.clientId} placeholder="from dev.twitch.tv/console (public client)" />
      <span class="k">Account</span>
      <div class="row">
        {#if secrets?.twitch}
          <span class="pill ok">linked</span>
          <button class="abtn" onclick={() => call('/api/twitch/logout', undefined, 'Twitch disconnected')}>Disconnect</button>
        {:else}
          <button class="abtn primary" disabled={!config.integrations.twitch.clientId || config.integrations.twitch.mock} onclick={() => call('/api/twitch/login', undefined, 'Enter the code at twitch.tv/activate')}>Connect Twitch…</button>
        {/if}
      </div>
      {#if s.integrations.deviceCode}
        <span class="k">Enter this code</span>
        <div class="row">
          <strong class="code mono">{s.integrations.deviceCode.userCode}</strong>
          <a href={s.integrations.deviceCode.verificationUri} target="_blank" rel="noopener">{s.integrations.deviceCode.verificationUri}</a>
        </div>
      {/if}
    </div>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>Art</h2></div>
    <div class="form">
      <label for="k-sgdb">SteamGridDB API key</label>
      <div class="row">
        <input id="k-sgdb" type="password" class="w-m mono" bind:value={sgdbKey} placeholder={secrets?.steamgriddbKey ? '•••••••• (saved)' : 'steamgriddb.com → Preferences → API'} />
        <button class="abtn" disabled={!sgdbKey} onclick={() => saveKey('steamgriddbKey', sgdbKey)}>Save</button>
        {#if secrets?.steamgriddbKey}<button class="abtn danger" onclick={() => saveKey('steamgriddbKey', null)}>Remove</button>{/if}
      </div>
      <label for="k-tmdb">TMDB key</label>
      <div class="row">
        <input id="k-tmdb" type="password" class="w-m mono" bind:value={tmdbKey} placeholder={secrets?.tmdbKey ? '•••••••• (saved)' : 'API key or read access token'} />
        <button class="abtn" disabled={!tmdbKey} onclick={() => saveKey('tmdbKey', tmdbKey)}>Save</button>
        {#if secrets?.tmdbKey}<button class="abtn danger" onclick={() => saveKey('tmdbKey', null)}>Remove</button>{/if}
      </div>
      <p class="hint">TMDB is a fallback for Continue Watching backdrops; Stremio's own Cinemeta covers most titles.</p>
    </div>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>YouTube & music videos</h2><span class="pill {pill(ytdlpOk)}">yt-dlp {ytdlpOk}</span></div>
    <div class="form">
      <label for="yt-url">YouTube TV URL</label>
      <input id="yt-url" class="w-l mono" bind:value={config.integrations.youtube.url} />
      <label for="yt-ua">TV user agent</label>
      <input id="yt-ua" class="w-l mono" bind:value={config.integrations.youtube.userAgent} />
      <p class="hint">youtube.com/tv only shows the TV interface to TV user agents. If Google stops accepting this one, change it here.</p>
      <label for="yt-rec">Recommendations</label>
      <div class="row">
        <select id="yt-rec" bind:value={config.integrations.youtube.recommendFrom}>
          <option value="">Off</option>
          <option value="firefox">Firefox</option>
          <option value="edge">Edge</option>
          <option value="chrome">Chrome</option>
          <option value="brave">Brave</option>
          <option value="opera">Opera</option>
          <option value="vivaldi">Vivaldi</option>
        </select>
        {#if s.feeds.youtube.status === 'ok'}<span class="pill ok">{s.feeds.youtube.items.length} videos</span>{:else if s.feeds.youtube.status === 'error'}<span class="pill err">error</span>{/if}
      </div>
      <p class="hint">
        Your YouTube home feed on the TV's Media tab. YouTube has no API for it, so yt-dlp reads it with the YouTube sign-in of the browser you pick here (on this PC). Firefox works
        best: Chrome and Edge lock their sign-in away from other programs. Off: nothing is read.
        {#if s.feeds.youtube.error}<br /><span class="err">{s.feeds.youtube.error}</span>{/if}
      </p>
      <label for="yd-path">yt-dlp path</label>
      <input id="yd-path" class="w-l mono" bind:value={config.integrations.ytdlp.path} placeholder="auto-detected" />
      <label for="yd-fmt">Format</label>
      <input id="yd-fmt" class="w-l mono" bind:value={config.integrations.ytdlp.format} />
      <p class="hint">Default: best quality up to 1080p, never AV1 (no hardware decode on UHD 630). Video only; it plays muted.</p>
      <label for="yd-cache">Clip cache</label>
      <div class="row"><input id="yd-cache" type="number" min="1" max="100" class="w-s" bind:value={config.integrations.ytdlp.cacheGb} /> <span class="muted">GB · clips are downloaded and played from this PC; the oldest go first</span></div>
      <span class="k">Updates</span>
      <label class="row"><input type="checkbox" bind:checked={config.integrations.ytdlp.autoUpdate} /> Keep yt-dlp updated (winget copies update with <span class="mono">winget upgrade yt-dlp.yt-dlp</span>)</label>
    </div>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>Moonlight games</h2><span class="pill {pill(s.integrations.moonlight)}">{s.integrations.moonlight}{s.games.length ? ` · ${s.games.length} games` : ''}</span></div>
    <div class="form">
      <label for="ml-host">Gaming PC</label>
      <input id="ml-host" class="w-m mono" bind:value={config.integrations.moonlight.host} placeholder="host name or IP (as paired in Moonlight)" />
      <label for="ml-path">Moonlight.exe</label>
      <input id="ml-path" class="w-l mono" bind:value={config.integrations.moonlight.path} placeholder="auto-detected" />
      <p class="hint">Pair this PC with the gaming PC once in Moonlight. The Media tab then lists its games (art from SteamGridDB) and starts streams straight into a game.</p>
    </div>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>Players</h2><span class="pill {pill(s.integrations.mpv)}">mpv {s.integrations.mpv}</span></div>
    <div class="form">
      <label for="mpv-path">mpv path</label>
      <input id="mpv-path" class="w-l mono" bind:value={config.integrations.mpv.path} placeholder="auto-detected" />
      <label for="mpv-args">Extra mpv arguments</label>
      <input id="mpv-args" class="w-l mono" value={config.integrations.mpv.args.join(' ')} onchange={(e) => (config.integrations.mpv.args = (e.target as HTMLInputElement).value.split(' ').filter(Boolean))} />
      <label for="ff-path">ffmpeg path</label>
      <input id="ff-path" class="w-l mono" bind:value={config.integrations.ffmpeg.path} placeholder="auto-detected" />
    </div>
  </div>
</div>

<style>
  .code {
    font-size: 1.5rem;
    letter-spacing: 0.12em;
    color: var(--accent);
  }
  a {
    color: var(--text-2);
  }
  .err {
    color: var(--danger);
  }
</style>
