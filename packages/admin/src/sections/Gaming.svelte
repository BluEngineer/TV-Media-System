<script lang="ts">
  // Gaming: the gaming PC whose HDMI is the panel's second input. Pair its companion,
  // choose how Play shows it (input, wake, the laptop's screen mode), and manage the
  // library it reports: hide, rename, launch overrides (exe, arguments, store link),
  // art from SteamGridDB or an upload, and games added by hand. Settings save with the
  // main Save button; game edits save per game.
  import { onMount } from 'svelte';
  import { STORE_NAMES, winBasename, type BrowseEntry, type GameEdit, type LaunchSpec, type ScannedGame, type TvState } from '@tvos/shared';
  import { admin, fmtTime } from '../lib/ctx';

  let { config = $bindable(), s }: { config: any; s: TvState } = $props();
  const { client, toast } = admin();

  interface Art {
    hero: string | null;
    logo: string | null;
    cover: string | null;
    colors: string[];
  }
  interface Row {
    game: ScannedGame;
    edit: GameEdit;
    name: string;
    hidden: boolean;
    launch: LaunchSpec | null;
    artId: string;
    art: Art;
    lastPlayed: number | null;
    running: boolean;
    /** Found on Steam or Wikipedia. */
    description: string | null;
  }
  interface Host {
    name: string;
    hostname: string;
    address: string | null;
    version: string | null;
    pairedAt: number;
    lastSeen: number | null;
    nics: { name: string; mac: string; address: string; primary: boolean }[];
  }
  interface Draft {
    name: string;
    hidden: boolean;
    artQuery: string;
    description: string;
    mode: 'default' | 'exe' | 'uri';
    exe: string;
    args: string;
    cwd: string;
    uri: string;
  }

  let host = $state<Host | null>(null);
  let rows = $state<Row[]>([]);
  let scannedAt = $state<number | null>(null);
  let scanErrors = $state<string[]>([]);
  let code = $state<{ code: string; expiresAt: number; tvUrl: string } | null>(null);
  let selId = $state<string | null>(null);
  let draft = $state<Draft | null>(null);
  let filter = $state('');
  let busy = $state(false);

  // Art search
  let kind = $state<'cover' | 'hero' | 'logo'>('cover');
  let query = $state('');
  let sgGames = $state<{ id: number; name: string }[]>([]);
  let sgGameId = $state<number | null>(null);
  let assets = $state<{ id: number; url: string; thumb: string; width: number; height: number }[]>([]);
  let uploadInput: HTMLInputElement | undefined = $state();

  // Add by hand
  let manName = $state('');
  let manExe = $state('');
  let manArgs = $state('');

  // Folder browser on the gaming PC
  let browser = $state<{ target: 'manual' | 'exe'; path: string; entries: BrowseEntry[]; loading: boolean; error: string | null } | null>(null);

  const status = $derived(s.gaming.host.status);
  const sel = $derived(rows.find((r) => r.game.id === selId) ?? null);
  const shown = $derived(rows.filter((r) => !filter.trim() || r.name.toLowerCase().includes(filter.trim().toLowerCase())));
  const installCmd = $derived(code ? `irm ${code.tvUrl}/companion/install.ps1 | iex` : '');
  const reportedMac = $derived(host?.nics.find((n) => n.primary)?.mac ?? host?.nics[0]?.mac ?? '');

  async function load(): Promise<void> {
    const r = await client.api<{ host: Host | null; scannedAt: number | null; scanErrors: string[]; games: Row[] }>('/api/gaming');
    host = r.host;
    rows = r.games.sort((a, b) => a.name.localeCompare(b.name));
    scannedAt = r.scannedAt;
    scanErrors = r.scanErrors;
    if (host) code = null;
    if (selId && !rows.some((x) => x.game.id === selId)) select(null);
  }

  // A new library, art or the PC coming and going shows up here by itself.
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  const liveSig = $derived(`${status}|${s.gaming.games.length}|${s.gaming.games.map((g) => `${g.id}:${g.art.cover ?? ''}${g.art.hero ?? ''}${g.art.logo ?? ''}:${g.running}`).join(',')}`);
  $effect(() => {
    void liveSig;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => void load().catch(() => undefined), 400);
  });

  function select(id: string | null): void {
    selId = id;
    const r = rows.find((x) => x.game.id === id);
    sgGames = [];
    assets = [];
    sgGameId = null;
    if (!r) {
      draft = null;
      return;
    }
    const l = r.edit.launch;
    draft = {
      name: r.edit.name ?? r.game.name,
      hidden: !!r.edit.hidden,
      artQuery: r.edit.artQuery ?? '',
      description: r.edit.description ?? '',
      mode: l?.mode ?? 'default',
      exe: l?.exe ?? r.game.exe ?? '',
      args: l?.args ?? r.game.args,
      cwd: l?.cwd ?? '',
      uri: l?.uri ?? r.game.uri ?? '',
    };
    query = r.edit.artQuery ?? r.name;
    void loadOptions(r.game.id);
  }

  async function call(fn: () => Promise<unknown>, ok?: string): Promise<void> {
    busy = true;
    try {
      await fn();
      if (ok) toast(ok);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      busy = false;
    }
  }

  const pair = () => call(async () => (code = await client.api('/api/gaming/pair-code', { method: 'POST', json: {} })));
  const rescan = () => call(async () => toast(`Found ${(await client.api<{ count: number }>('/api/gaming/rescan', { method: 'POST', json: {} })).count} games`));
  const wake = () => call(() => client.api('/api/gaming/wake', { method: 'POST', json: {} }), 'Wake-on-LAN sent');
  const unpair = () => {
    if (!confirm('Unpair the gaming PC? Its companion stops connecting until it is paired again. The library and your edits stay.')) return;
    void call(async () => {
      await client.api('/api/gaming/host', { method: 'DELETE' });
      await load();
    }, 'Unpaired');
  };

  function editFrom(d: Draft, r: Row): GameEdit {
    const e: GameEdit = {};
    if (d.name.trim() && d.name.trim() !== r.game.name) e.name = d.name.trim();
    if (d.hidden) e.hidden = true;
    if (d.artQuery.trim()) e.artQuery = d.artQuery.trim();
    if (d.description.trim()) e.description = d.description.trim();
    if (d.mode === 'exe') e.launch = { mode: 'exe', exe: d.exe.trim(), args: d.args, cwd: d.cwd.trim() };
    else if (d.mode === 'uri') e.launch = { mode: 'uri', uri: d.uri.trim() };
    return e;
  }

  async function putEdit(r: Row, e: GameEdit, ok: string): Promise<void> {
    await call(async () => {
      await client.api(`/api/gaming/games/${encodeURIComponent(r.game.id)}`, { method: 'PUT', json: e });
      await load();
    }, ok);
  }

  const saveGame = () => sel && draft && putEdit(sel, editFrom(draft, sel), 'Game saved');

  function toggleHidden(r: Row): void {
    void putEdit(r, { ...r.edit, hidden: !r.hidden || undefined }, r.hidden ? `${r.name} shows again` : `${r.name} hidden`);
  }

  const play = (r: Row) => call(() => client.request({ t: 'gaming.play', gameId: r.game.id }, 180_000), `Starting ${r.name}`);

  function removeManual(r: Row): void {
    if (!confirm(`Remove ${r.name}?`)) return;
    void call(async () => {
      await client.api(`/api/gaming/games/${encodeURIComponent(r.game.id)}`, { method: 'DELETE' });
      await load();
    }, 'Removed');
  }

  const addManual = () =>
    call(async () => {
      const g = await client.api<ScannedGame>('/api/gaming/games', { method: 'POST', json: { name: manName, exe: manExe, args: manArgs } });
      manName = manExe = manArgs = '';
      await load();
      select(g.id);
    }, 'Game added');

  function launchLine(r: Row): string {
    const l = r.launch;
    if (!l) return 'nothing to start';
    if (l.mode === 'uri') return l.uri;
    return `${winBasename(l.exe)}${l.args ? ' ' + l.args : ''}`;
  }

  // ── Folder browser (on the gaming PC)
  async function browse(target: 'manual' | 'exe', path: string): Promise<void> {
    browser = { target, path, entries: browser?.entries ?? [], loading: true, error: null };
    try {
      const r = await client.api<{ path: string; entries: BrowseEntry[] }>(`/api/gaming/browse?path=${encodeURIComponent(path)}`);
      browser = { target, path: r.path, entries: r.entries, loading: false, error: null };
    } catch (e) {
      browser = { target, path, entries: [], loading: false, error: (e as Error).message };
    }
  }

  function startBrowse(target: 'manual' | 'exe', current: string): void {
    const dir = current.trim() ? current.replace(/[\\/][^\\/]*\.exe$/i, '') : '';
    void browse(target, dir);
  }

  function up(path: string): string {
    const p = path.replace(/[\\/]+$/, '');
    if (/^[a-z]:$/i.test(p)) return '';
    const i = p.lastIndexOf('\\');
    return i > 2 ? p.slice(0, i) : `${p.slice(0, 2)}\\`;
  }

  function choose(e: BrowseEntry): void {
    if (!browser) return;
    if (e.kind !== 'exe') {
      void browse(browser.target, e.path);
      return;
    }
    if (browser.target === 'manual') {
      manExe = e.path;
      if (!manName) manName = e.name.replace(/\.exe$/i, '');
    } else if (draft) {
      draft.exe = e.path;
      draft.mode = 'exe';
    }
    browser = null;
  }

  // ── Art
  async function searchArt(): Promise<void> {
    await call(async () => {
      sgGames = (await client.api<{ games: { id: number; name: string }[] }>(`/api/art/search?q=${encodeURIComponent(query)}`)).games;
      if (sgGames[0]) await pickGame(sgGames[0].id);
    });
  }

  async function pickGame(id: number): Promise<void> {
    sgGameId = id;
    assets = (await client.api<{ assets: typeof assets }>(`/api/art/assets?gameId=${id}&kind=${kind}`)).assets.slice(0, 24);
  }

  $effect(() => {
    void kind;
    if (sgGameId) void pickGame(sgGameId);
  });

  // Through the game, so the SteamGridDB match it came from is remembered for later lookups.
  const useAsset = (url: string) =>
    sel &&
    call(async () => {
      await client.api(`/api/gaming/games/${encodeURIComponent(sel.game.id)}/art-pick`, { method: 'POST', json: { url, kind, sgdbId: sgGameId } });
      await load();
    }, 'Art updated');

  /** The game's SteamGridDB matches and images straight away, without a search. */
  async function loadOptions(id: string): Promise<void> {
    if (s.integrations.steamgriddb !== 'connected') return;
    try {
      const r = await client.api<{ matches: { id: number; name: string }[]; sgdbId: number | null; options: typeof assets }>(
        `/api/gaming/games/${encodeURIComponent(id)}/art-options?kind=${kind}`,
      );
      if (selId !== id) return;
      sgGames = r.matches;
      sgGameId = r.sgdbId;
      assets = r.options.slice(0, 24);
    } catch {
      /* the search box still works */
    }
  }

  async function upload(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file || !sel) return;
    const r = sel;
    await call(async () => {
      const form = new FormData();
      form.append('file', file);
      await client.api(`/api/art/${r.artId}/upload?kind=${kind}`, { method: 'POST', body: form });
      await load();
    }, 'Uploaded');
    if (uploadInput) uploadInput.value = '';
  }

  const clearArt = () =>
    sel &&
    call(async () => {
      await client.api(`/api/art/${sel.artId}?kind=${kind}`, { method: 'DELETE' });
      await load();
    });

  const autoArt = () => sel && call(() => client.api(`/api/gaming/games/${encodeURIComponent(sel.game.id)}/art`, { method: 'POST', json: {} }), 'Looking up art; it appears in a moment');

  onMount(() => void load().catch((e) => toast((e as Error).message, 'err')));
</script>

<div class="section">
  <h1>Gaming</h1>

  <div class="panel">
    <div class="panel-head">
      <h2>Gaming PC</h2>
      <span class="pill" class:ok={status === 'online'} class:warn={status === 'offline' || status === 'waking'}>{status === 'online' && s.gaming.host.local ? 'online · this PC' : status}</span>
    </div>
    {#if host}
      <div class="form">
        <span class="k">Name</span>
        <span>{host.name} <span class="muted mono">{host.hostname}{host.address ? ` · ${host.address}` : ''}{host.version ? ` · companion ${host.version}` : ''}</span></span>
        <span class="k">Last seen</span>
        <span>{status === 'online' ? 'now' : fmtTime(host.lastSeen)} <span class="muted">· paired {fmtTime(host.pairedAt)}</span></span>
        <span class="k">Network</span>
        <span class="mono">{#each host.nics as n (n.mac)}<span class:muted={!n.primary}>{n.name} {n.mac} {n.address}{n.primary ? ' (reaches this PC)' : ''}</span><br />{:else}<span class="muted">reported once the companion connects</span>{/each}</span>
        <span class="k">Library</span>
        <span>{rows.length} games{scannedAt ? ` · scanned ${fmtTime(scannedAt)}` : ''}{#if scanErrors.length}<span class="pill warn" title={scanErrors.join('\n')}>{scanErrors.length} warnings</span>{/if}</span>
      </div>
      <div class="row">
        <button class="abtn" disabled={busy || status !== 'online'} onclick={rescan}>{s.gaming.host.scanning ? 'Scanning…' : 'Rescan games'}</button>
        <button class="abtn" disabled={busy || status === 'online' || !s.gaming.host.canWake} onclick={wake}>Wake now</button>
        <button class="abtn" disabled={busy} onclick={pair}>Pair again</button>
        <button class="abtn danger" disabled={busy} onclick={unpair}>Unpair</button>
      </div>
    {:else}
      <p class="hint">
        A small companion program on the gaming PC lists its games (Steam, GOG, Epic) and starts them; the TV then switches to HDMI 2. It needs Node.js
        22+, which the installer adds with winget, and no admin rights.
      </p>
      <div class="row"><button class="abtn primary" disabled={busy} onclick={pair}>Pair the gaming PC</button></div>
    {/if}
    {#if code}
      <div class="pairbox">
        <div>
          <span class="muted">Pairing code (10 minutes)</span>
          <strong class="mono big">{code.code}</strong>
        </div>
        <ol>
          <li>On the gaming PC, open <strong>PowerShell</strong> (Start → type “PowerShell” → Enter).</li>
          <li>
            Paste this and press Enter:
            <input class="w-l mono cmd" readonly value={installCmd} onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
          </li>
          <li>Type the code <strong class="mono">{code.code}</strong> when it asks, and a name for the PC.</li>
        </ol>
        <p class="hint">
          It installs to %LOCALAPPDATA%\TVOS Companion and starts at every sign-in. Without internet on that PC: copy <span class="mono">packages\companion\dist</span>
          over and run “Install TV OS companion.cmd”. If the TV PC's address changes, run the installer again.
        </p>
      </div>
    {/if}
  </div>

  <div class="panel">
    <h2>When a game starts</h2>
    <div class="form">
      <label for="g-input">Picture on the TV</label>
      <select id="g-input" bind:value={config.gaming.input}>
        <option value="auto">Switch to HDMI 2 (or, when the games run on this PC, raise the game over the TV)</option>
        <option value="game">Always switch to HDMI 2</option>
        <option value="none">Leave the panel alone</option>
      </select>
      <span class="k">When it closes</span>
      <label class="row"><input type="checkbox" bind:checked={config.gaming.returnOnExit} /> Back to TV OS (the media PC's input)</label>
      <span class="k">Several screens</span>
      <label class="row"><input type="checkbox" bind:checked={config.gaming.tvMain} /> Games on this PC: make the TV the main display while one runs</label>
      <p class="hint">Games open on Windows' main display. Only matters when the games run on the TV PC itself and it has other screens; the main display comes back when the game closes.</p>
      <label for="g-display">Gaming PC's screens</label>
      <select id="g-display" bind:value={config.gaming.display}>
        <option value="leave">Leave as they are</option>
        <option value="external">TV only (Win+P “Second screen only”)</option>
        <option value="clone">Duplicate</option>
        <option value="extend">Extend</option>
      </select>
      <p class="hint">Switched just before the game opens, so it lands on the TV. Handy for a laptop with its lid open.</p>
      <span class="k">Wake-on-LAN</span>
      <label class="row"><input type="checkbox" bind:checked={config.gaming.wakeOnLan} /> Play wakes the gaming PC when it is asleep or off</label>
      <label for="g-mac">MAC address</label>
      <input id="g-mac" class="w-m mono" bind:value={config.gaming.mac} placeholder={reportedMac || 'reported by the companion'} />
      <p class="hint">Empty: the adapter that reaches this PC. Wake-on-LAN must be on in the gaming PC's BIOS and network adapter settings; a wired connection wakes most reliably.</p>
      <label for="g-wait">Wait for it</label>
      <span class="row"><input id="g-wait" type="number" min="10" max="600" class="w-s" bind:value={config.gaming.wakeWaitSec} /> seconds</span>
    </div>
  </div>

  <div class="split">
    <div class="panel list">
      <div class="panel-head">
        <h2>Library</h2>
        <input class="w-m" bind:value={filter} placeholder="Filter" />
      </div>
      {#if rows.length}
        <table>
          <thead><tr><th></th><th>Game</th><th>Starts</th><th>Show</th></tr></thead>
          <tbody>
            {#each shown as r (r.game.id)}
              <tr class:sel={r.game.id === selId} class:hid={r.hidden} onclick={() => select(r.game.id)}>
                <td class="thumb">{#if r.art.cover}<img src={r.art.cover} alt="" />{:else}<span></span>{/if}</td>
                <td>
                  {r.name}
                  <div class="muted small">{STORE_NAMES[r.game.store]}{r.running ? ' · running' : ''}{r.lastPlayed ? ` · played ${fmtTime(r.lastPlayed)}` : ''}</div>
                </td>
                <td class="mono small launch" title={r.launch?.mode === 'exe' ? r.launch.exe : ''}>{launchLine(r)}</td>
                <td>
                  <input type="checkbox" checked={!r.hidden} aria-label="Show on the TV" onclick={(e) => e.stopPropagation()} onchange={() => toggleHidden(r)} />
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <p class="hint">{host ? 'No games yet. They appear when the companion has scanned the gaming PC.' : 'Pair the gaming PC first.'}</p>
      {/if}

      <h2>Add a game by hand</h2>
      <div class="form">
        <label for="m-name">Name</label>
        <input id="m-name" class="w-m" bind:value={manName} />
        <label for="m-exe">Program</label>
        <span class="row">
          <input id="m-exe" class="w-l mono" bind:value={manExe} placeholder="D:\Games\Game\game.exe, or steam://rungameid/…" />
          <button class="abtn" disabled={status !== 'online'} onclick={() => startBrowse('manual', manExe)}>Browse…</button>
        </span>
        <label for="m-args">Arguments</label>
        <input id="m-args" class="w-l mono" bind:value={manArgs} />
      </div>
      <div class="row"><button class="abtn primary" disabled={busy || !manExe.trim()} onclick={addManual}>Add game</button></div>
    </div>

    {#if sel && draft}
      {@const r = sel}
      {@const d = draft}
      <div class="col">
        <div class="panel">
          <div class="panel-head">
            <h2>{r.name}</h2>
            <div class="row">
              <button class="abtn" disabled={busy || !r.launch} onclick={() => play(r)}>Play</button>
              {#if r.game.store === 'manual'}<button class="abtn danger" onclick={() => removeManual(r)}>Remove</button>{/if}
            </div>
          </div>
          <div class="form">
            <label for="d-name">Name</label>
            <input id="d-name" class="w-l" bind:value={d.name} />
            <label for="d-desc">Description</label>
            <textarea id="d-desc" class="w-l" rows="3" bind:value={d.description} placeholder={r.description ?? 'Found on Steam or Wikipedia once the PC has sent its games'}></textarea>
            <p class="hint">Empty: the one found automatically (Steam's store text, else Wikipedia).</p>
            <span class="k">On the TV</span>
            <label class="row"><input type="checkbox" bind:checked={d.hidden} /> Hidden</label>
            <span class="k">Folder</span>
            <span class="mono small">{r.game.installDir || '—'}</span>
            <span class="k">Start with</span>
            <span class="row">
              <label class="row"><input type="radio" bind:group={d.mode} value="default" /> As found</label>
              <label class="row"><input type="radio" bind:group={d.mode} value="exe" /> A program</label>
              <label class="row"><input type="radio" bind:group={d.mode} value="uri" /> Store link</label>
            </span>
            {#if d.mode === 'default'}
              <span></span>
              <p class="hint mono">
                {r.game.defaultMode === 'uri' && r.game.uri
                  ? r.game.uri
                  : r.game.defaultMode === 'store' && r.game.storeLaunch
                    ? `${r.game.storeLaunch.exe} ${r.game.storeLaunch.args}`
                    : r.game.exe
                      ? `${r.game.exe}${r.game.args ? ' ' + r.game.args : ''}`
                      : 'nothing found: pick a program'}
                {#if r.game.store === 'steam'}<br /><span class="plain">Steam games start through Steam (DRM, cloud saves, launch options). “A program” starts the exe directly.</span>{/if}
                {#if r.game.store === 'battlenet'}<br /><span class="plain">Battle.net games start through Battle.net, like its Play button (sign-in, anti-cheat). Most refuse to start any other way.</span>{/if}
              </p>
            {:else if d.mode === 'exe'}
              <label for="d-exe">Program</label>
              <span class="row">
                <input id="d-exe" class="w-l mono" bind:value={d.exe} />
                <button class="abtn" disabled={status !== 'online'} onclick={() => startBrowse('exe', d.exe)}>Browse…</button>
              </span>
              {#if r.game.candidates.length > 1}
                <span class="k">Found</span>
                <span class="row">
                  {#each r.game.candidates as c (c)}
                    <button class="abtn" class:primary={c.toLowerCase() === d.exe.toLowerCase()} title={c} onclick={() => (d.exe = c)}>{winBasename(c)}</button>
                  {/each}
                </span>
              {/if}
              <label for="d-args">Arguments</label>
              <input id="d-args" class="w-l mono" bind:value={d.args} />
              <label for="d-cwd">Start in</label>
              <input id="d-cwd" class="w-l mono" bind:value={d.cwd} placeholder="the program's folder" />
            {:else}
              <label for="d-uri">Link</label>
              <input id="d-uri" class="w-l mono" bind:value={d.uri} placeholder="steam://rungameid/1091500" />
              <p class="hint">Starts through the store's app (steam://, com.epicgames.launcher://, …): for games that need it running.</p>
            {/if}
          </div>
          <div class="row"><button class="abtn primary" disabled={busy} onclick={saveGame}>Save game</button></div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h2>Art</h2>
            <div class="row">
              {#each ['cover', 'hero', 'logo'] as k (k)}
                <button class="abtn" class:primary={kind === k} onclick={() => (kind = k as typeof kind)}>{k === 'cover' ? 'Cover' : k === 'hero' ? 'Hero' : 'Logo'}</button>
              {/each}
            </div>
          </div>
          <div class="artrow">
            <div class="cover">{#if r.art.cover}<img src={r.art.cover} alt="" />{:else}<span class="muted">no cover</span>{/if}</div>
            <div class="hero" style:background={r.art.hero ? `center / cover url("${r.art.hero}")` : undefined}>
              {#if r.art.logo}<img src={r.art.logo} alt="" />{:else if !r.art.hero}<span class="muted">no hero</span>{/if}
            </div>
          </div>
          <div class="row">
            <input class="w-m" bind:value={query} placeholder="Search SteamGridDB" onkeydown={(e) => e.key === 'Enter' && searchArt()} />
            <button class="abtn" disabled={busy || s.integrations.steamgriddb !== 'connected'} onclick={searchArt}>Search</button>
            <input bind:this={uploadInput} type="file" accept="image/*" hidden onchange={upload} />
            <button class="abtn" disabled={busy} onclick={() => uploadInput?.click()}>Upload…</button>
            <button class="abtn danger" onclick={clearArt}>Remove {kind}</button>
            <button class="abtn" disabled={busy || s.integrations.steamgriddb !== 'connected'} onclick={autoArt}>Find automatically</button>
          </div>
          <div class="form">
            <label for="d-q">Search words</label>
            <input id="d-q" class="w-m" bind:value={d.artQuery} placeholder={r.game.name} />
            <p class="hint">When automatic art finds the wrong game: the words to search for instead (Save game).</p>
          </div>
          {#if s.integrations.steamgriddb !== 'connected'}<p class="hint">Add a SteamGridDB API key in Integrations to find art. Uploads always work.</p>{/if}
          {#if sgGames.length}
            <div class="row">
              {#each sgGames.slice(0, 8) as g (g.id)}
                <button class="abtn" class:primary={sgGameId === g.id} onclick={() => pickGame(g.id)}>{g.name}</button>
              {/each}
            </div>
          {/if}
          {#if assets.length}
            <div class="assets {kind}">
              {#each assets as a (a.id)}
                <button class="asset" disabled={busy} onclick={() => useAsset(a.url)} title={`${a.width}×${a.height}`}><img src={a.thumb} alt="" loading="lazy" /></button>
              {/each}
            </div>
          {:else if sgGameId}
            <p class="hint">No {kind} art for this entry.</p>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</div>

{#if browser}
  {@const b = browser}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" onclick={() => (browser = null)}></div>
  <div class="browser panel" role="dialog" aria-label="Choose a program on the gaming PC">
    <div class="panel-head">
      <h2>On {host?.name ?? 'the gaming PC'}</h2>
      <button class="abtn" onclick={() => (browser = null)}>Close</button>
    </div>
    <div class="row">
      <button class="abtn" disabled={!b.path} onclick={() => browse(b.target, up(b.path))}>Up</button>
      <span class="mono">{b.path || 'Drives'}</span>
    </div>
    {#if b.error}<p class="hint err">{b.error}</p>{/if}
    <div class="entries">
      {#each b.entries as e (e.path)}
        <button class="entry" class:exe={e.kind === 'exe'} onclick={() => choose(e)}>
          <span>{e.kind === 'exe' ? '▶' : '▸'}</span>{e.name}
          {#if e.size}<span class="muted size">{Math.round(e.size / 1048576)} MB</span>{/if}
        </button>
      {:else}
        <p class="hint">{b.loading ? 'Loading…' : 'Nothing here'}</p>
      {/each}
    </div>
  </div>
{/if}

<style>
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 1rem;
    align-items: start;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .small {
    font-size: 0.75rem;
  }
  tbody tr {
    cursor: pointer;
  }
  tr.hid td {
    opacity: 0.5;
  }
  .thumb {
    width: 2.25rem;
  }
  .thumb img,
  .thumb span {
    display: block;
    width: 2rem;
    height: 3rem;
    object-fit: cover;
    border-radius: 2px;
    background: #1a1c22;
  }
  .launch {
    max-width: 12rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pairbox {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 1rem;
    border: 1px solid var(--accent);
    border-radius: var(--r-2);
  }
  .pairbox div {
    display: flex;
    flex-direction: column;
  }
  .big {
    font-size: 2.25rem;
    letter-spacing: 0.12em;
  }
  ol {
    margin: 0;
    padding-left: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .cmd {
    display: block;
    margin-top: 0.375rem;
  }
  .plain {
    font-family: inherit;
  }
  .artrow {
    display: grid;
    grid-template-columns: 6.5rem minmax(0, 1fr);
    gap: 0.75rem;
  }
  .artrow .cover {
    aspect-ratio: 2 / 3;
    border-radius: var(--r-2);
    overflow: hidden;
    background: #0b0c0f;
    display: grid;
    place-items: center;
    font-size: 0.75rem;
  }
  .artrow .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .artrow .hero {
    border-radius: var(--r-2);
    background: #0b0c0f;
    display: flex;
    align-items: flex-end;
    padding: 0.75rem;
    font-size: 0.75rem;
  }
  .artrow .hero img {
    max-width: 60%;
    max-height: 4rem;
    object-fit: contain;
  }
  .assets {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
  }
  .assets.cover {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  .assets.logo {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .asset {
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    overflow: hidden;
    background: #0b0c0f;
    aspect-ratio: 16 / 9;
  }
  .assets.cover .asset {
    aspect-ratio: 2 / 3;
  }
  .asset:hover {
    border-color: var(--accent);
  }
  .asset img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .assets.logo .asset img {
    object-fit: contain;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 30;
    background: rgba(5, 6, 8, 0.6);
  }
  .browser {
    position: fixed;
    z-index: 31;
    left: 50%;
    top: 8vh;
    transform: translateX(-50%);
    width: min(44rem, calc(100vw - 2rem));
    max-height: 80vh;
  }
  .entries {
    overflow: auto;
    display: flex;
    flex-direction: column;
    min-height: 10rem;
  }
  .entry {
    display: flex;
    gap: 0.625rem;
    align-items: center;
    padding: 0.4375rem 0.5rem;
    border: 0;
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text);
    text-align: left;
    font-size: 0.875rem;
  }
  .entry:hover {
    background: rgba(236, 238, 242, 0.06);
  }
  .entry.exe {
    color: var(--accent);
  }
  .size {
    margin-left: auto;
    font-size: 0.75rem;
  }
  .err {
    color: var(--danger);
  }

  @media (max-width: 760px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
    }
    .assets.cover {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
</style>
