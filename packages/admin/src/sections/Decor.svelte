<script lang="ts">
  // Decor Studio (§5.14, §5.15): wallpaper library, playlists, scenes (each with
  // a picture preset), rules that pick a scene, idle start and holidays.
  import { onMount } from 'svelte';
  import type { DecorConfig, Holiday, Playlist, Rule, Scene, Season, SunPhase, TvState, Wallpaper, WeatherKind } from '@tvos/shared';
  import { admin } from '../lib/ctx';

  let { s }: { s: TvState } = $props();
  const { client, toast } = admin();

  type Tab = 'wallpapers' | 'playlists' | 'scenes' | 'rules' | 'idle';
  let tab = $state<Tab>('wallpapers');
  let cfg = $state<DecorConfig | null>(null);
  let saved = $state('');
  let wallpapers = $state<Wallpaper[]>([]);
  let builtinHolidays = $state<Holiday[]>([]);
  let context = $state<{ weather: string | null; season: string; sun: string[]; holidays: string[] } | null>(null);
  let roots = $state<{ index: number; name: string }[]>([]);
  let busy = $state(false);

  const dirty = $derived(cfg !== null && JSON.stringify(cfg) !== saved);

  async function load(): Promise<void> {
    const r = await client.api<{ config: DecorConfig; wallpapers: Wallpaper[]; builtinHolidays: Holiday[]; context: typeof context }>('/api/decor');
    cfg = r.config;
    saved = JSON.stringify(r.config);
    wallpapers = r.wallpapers;
    builtinHolidays = r.builtinHolidays;
    context = r.context;
  }

  async function reloadWallpapers(): Promise<void> {
    const r = await client.api<{ wallpapers: Wallpaper[] }>('/api/decor');
    wallpapers = r.wallpapers;
  }

  async function save(): Promise<void> {
    try {
      await client.api('/api/decor', { method: 'PUT', json: $state.snapshot(cfg) });
      saved = JSON.stringify(cfg);
      toast('Decor saved · backup created');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  function uid(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  }

  const wpName = (id: string) => wallpapers.find((w) => w.id === id)?.name ?? id;
  function preview(w: Wallpaper): string {
    if (w.thumb) return `center / cover no-repeat url("${w.thumb}")`;
    const g: Record<string, string> = {
      drift: 'radial-gradient(circle at 25% 30%, #2a6c8c, transparent 60%), radial-gradient(circle at 80% 70%, #6b2a62, transparent 60%), #07080c',
      aurora: 'radial-gradient(ellipse at 50% 30%, rgba(60,230,160,.5), transparent 60%), linear-gradient(#020409, #0b1a1c)',
      dusk: 'linear-gradient(#0a0f26, #2a2350 40%, #7b3f5a 65%, #e0794a 85%, #f2b06b)',
      clock: 'radial-gradient(circle at 30% 30%, rgba(70,90,160,.5), transparent 60%), #06070a',
    };
    if (w.kind === 'builtin') return g[w.src] ?? '#111';
    if (w.kind === 'photos') return 'linear-gradient(135deg, #5a3a22, #2a3b5a)';
    return 'linear-gradient(135deg, #1d2a4a, #0c111c)';
  }

  // ───── Wallpapers ─────
  let uploadInput: HTMLInputElement | undefined = $state();
  let uploadName = $state('');
  let urlName = $state('');
  let urlValue = $state('');
  let folderName = $state('');
  let folderRoot = $state(0);
  let folderPath = $state('');
  let we = $state<{ path: string; title: string; type: string; mode: 'copy' | 'engine' | null; supported: boolean; imported: boolean; hidden: boolean; bundled: boolean }[] | null>(null);
  let weSel = $state<Record<string, boolean>>({});

  async function upload(e: Event): Promise<void> {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    busy = true;
    try {
      const form = new FormData();
      form.append('name', uploadName);
      form.append('file', f, f.name);
      await client.api('/api/decor/wallpapers/upload', { method: 'POST', body: form });
      toast('Wallpaper added');
      uploadName = '';
      await reloadWallpapers();
    } catch (err) {
      toast((err as Error).message, 'err');
    } finally {
      busy = false;
      if (uploadInput) uploadInput.value = '';
    }
  }

  async function addUrl(): Promise<void> {
    try {
      await client.api('/api/decor/wallpapers/url', { method: 'POST', json: { name: urlName, url: urlValue } });
      urlName = urlValue = '';
      await reloadWallpapers();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async function addFolder(): Promise<void> {
    try {
      await client.api('/api/decor/wallpapers/folder', { method: 'POST', json: { name: folderName, root: folderRoot, path: folderPath } });
      folderName = folderPath = '';
      await reloadWallpapers();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async function rename(w: Wallpaper, name: string): Promise<void> {
    if (name.trim() === w.name) return;
    await client.api(`/api/decor/wallpapers/${encodeURIComponent(w.id)}`, { method: 'PATCH', json: { name } });
    await reloadWallpapers();
  }

  async function remove(w: Wallpaper): Promise<void> {
    const msg = w.kind === 'engine' ? `Remove “${w.name}” from the library? It stays in Wallpaper Engine; add it again under Wallpaper Engine below.` : `Delete “${w.name}”?`;
    if (!confirm(msg)) return;
    await client.api(`/api/decor/wallpapers/${encodeURIComponent(w.id)}`, { method: 'DELETE' });
    await reloadWallpapers();
  }

  async function scanWe(): Promise<void> {
    busy = true;
    try {
      if (dirty) await save();
      we = (await client.api<{ candidates: NonNullable<typeof we> }>('/api/decor/wallpaper-engine')).candidates;
      weSel = {};
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      busy = false;
    }
  }

  async function importWe(): Promise<void> {
    const paths = Object.entries(weSel).filter(([, v]) => v).map(([k]) => k);
    if (!paths.length) return;
    busy = true;
    try {
      const r = await client.api<{ imported: Wallpaper[] }>('/api/decor/wallpaper-engine/import', { method: 'POST', json: { paths } });
      toast(`Imported ${r.imported.length} wallpaper${r.imported.length === 1 ? '' : 's'}`);
      await reloadWallpapers();
      await scanWe();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      busy = false;
    }
  }

  // ───── Playlists / scenes / rules ─────
  let plSel = $state<string | null>(null);
  let scSel = $state<string | null>(null);
  let ruSel = $state<string | null>(null);
  const pl = $derived(cfg?.playlists.find((p) => p.id === plSel) ?? null);
  const sc = $derived(cfg?.scenes.find((x) => x.id === scSel) ?? null);
  const ru = $derived(cfg?.rules.find((x) => x.id === ruSel) ?? null);

  function addPlaylist(): void {
    if (!cfg) return;
    const p: Playlist = { id: uid('pl'), name: 'New playlist', items: [], shuffle: false };
    cfg.playlists.push(p);
    plSel = p.id;
  }

  /** One click from a library wallpaper to a scene that plays it. */
  async function sceneFrom(w: Wallpaper): Promise<void> {
    if (!cfg) return;
    const x: Scene = { id: uid('scene'), name: w.name, playlistId: null, wallpaperId: w.id, presetId: null, clock: w.kind === 'engine' ? 'none' : 'small', weather: w.kind !== 'engine' };
    cfg.scenes.push(x);
    scSel = x.id;
    tab = 'scenes';
    await save();
  }

  function addScene(): void {
    if (!cfg) return;
    const x: Scene = { id: uid('scene'), name: 'New scene', playlistId: cfg.playlists[0]?.id ?? null, wallpaperId: null, presetId: 'decor', clock: 'small', weather: true };
    cfg.scenes.push(x);
    scSel = x.id;
  }

  function addRule(): void {
    if (!cfg) return;
    const r: Rule = { id: uid('rule'), name: 'New rule', enabled: true, sceneId: cfg.scenes[0]?.id ?? '', when: {} };
    cfg.rules.push(r);
    ruSel = r.id;
  }

  function moveIn<T>(list: T[], i: number, d: number): void {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
  }

  function toggleIn<T>(arr: T[] | undefined, v: T): T[] {
    const a = arr ?? [];
    return a.includes(v) ? a.filter((x) => x !== v) : [...a, v];
  }

  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const SUN: SunPhase[] = ['day', 'golden', 'night'];
  const WEATHER: WeatherKind[] = ['clear', 'clouds', 'fog', 'rain', 'snow', 'storm'];
  const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];
  const allHolidays = $derived([...builtinHolidays, ...(cfg?.holidays ?? [])]);

  function summary(r: Rule): string {
    const w = r.when;
    const parts: string[] = [];
    if (w.time) parts.push(`${w.time.from}–${w.time.to}`);
    if (w.sun?.length) parts.push(w.sun.join('/'));
    if (w.weekdays?.length) parts.push(w.weekdays.map((d) => DAYS[d]).join(' '));
    if (w.weather?.length) parts.push(w.weather.join('/'));
    if (w.seasons?.length) parts.push(w.seasons.join('/'));
    if (w.holidays?.length) parts.push(w.holidays.map((h) => allHolidays.find((x) => x.id === h)?.name ?? h).join(', '));
    return parts.join(' · ') || 'always';
  }

  async function previewScene(id: string): Promise<void> {
    try {
      if (dirty) await save();
      await client.request({ t: 'decor.start', sceneId: id });
      toast('Playing on the TV · press any button there (or Stop) to return');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  onMount(async () => {
    await load();
    plSel = cfg?.playlists[0]?.id ?? null;
    scSel = cfg?.scenes[0]?.id ?? null;
    ruSel = cfg?.rules[0]?.id ?? null;
    roots = (await client.api<{ roots: typeof roots }>('/api/media/photos/roots').catch(() => ({ roots: [] }))).roots;
  });
</script>

<div class="section">
  <div class="panel-head">
    <h1>Decor Studio</h1>
    <div class="row">
      {#if s.decor.active}<button class="abtn" onclick={() => client.request({ t: 'decor.stop' })}>Stop decor on TV</button>{/if}
      <button class="abtn primary" disabled={!dirty} onclick={save}>Save</button>
    </div>
  </div>
  <p class="hint">
    Now: {context ? [context.season, context.sun.join('/'), context.weather ?? 'weather unknown', ...context.holidays].join(' · ') : '…'} → plays
    <strong>{s.decor.suggested?.sceneName ?? '—'}</strong>{s.decor.suggested?.rule ? ` (rule “${s.decor.suggested.rule}”)` : ' (default scene)'}.
  </p>

  <div class="tabs">
    {#each [['wallpapers', 'Wallpapers'], ['playlists', 'Playlists'], ['scenes', 'Scenes'], ['rules', 'Rules'], ['idle', 'Idle & holidays']] as [id, name] (id)}
      <button class:active={tab === id} onclick={() => (tab = id as Tab)}>{name}</button>
    {/each}
  </div>

  {#if cfg}
    {#if tab === 'wallpapers'}
      <div class="panel">
        <div class="panel-head"><h2>Library</h2><span class="hint">{wallpapers.length} wallpapers</span></div>
        <p class="hint">Your Wallpaper Engine subscriptions appear here by themselves (marked WE). Use <strong>New scene</strong> on any wallpaper to play it, or add it to a playlist.</p>
        <div class="wgrid">
          {#each wallpapers as w (w.id)}
            <div class="wcard">
              <div class="wthumb" style:background={preview(w)}>
                <span class="pill">{w.kind === 'engine' ? 'scene' : w.kind}{w.source === 'wallpaper-engine' ? ' · WE' : ''}</span>
              </div>
              {#if w.kind === 'builtin'}
                <span class="wname">{w.name}</span>
              {:else}
                <input class="wname-in" value={w.name} onchange={(e) => rename(w, (e.target as HTMLInputElement).value)} aria-label="Name" />
              {/if}
              <div class="row">
                <button class="abtn mini" onclick={() => sceneFrom(w)}>New scene</button>
                {#if w.kind !== 'builtin'}<button class="abtn danger mini" onclick={() => remove(w)}>{w.kind === 'engine' ? 'Remove' : 'Delete'}</button>{/if}
              </div>
            </div>
          {/each}
        </div>
      </div>

      <div class="panel">
        <h2>Add wallpapers</h2>
        <div class="form">
          <span class="k">Video or image</span>
          <div class="row">
            <input class="w-m" bind:value={uploadName} placeholder="Name (optional)" />
            <input bind:this={uploadInput} type="file" accept="video/*,image/*" hidden onchange={upload} />
            <button class="abtn" disabled={busy} onclick={() => uploadInput?.click()}>Upload…</button>
          </div>
          <p class="hint">MP4 (H.264/HEVC) or WebM (VP9) loops play muted, full screen. No AV1 (no hardware decode on UHD 630).</p>
          <span class="k">Web page</span>
          <div class="row">
            <input class="w-m" bind:value={urlName} placeholder="Name" />
            <input class="w-l mono" bind:value={urlValue} placeholder="https://… (clock, live view, generative art)" />
            <button class="abtn" disabled={!urlValue.trim()} onclick={addUrl}>Add</button>
          </div>
          <span class="k">Photo folder</span>
          <div class="row">
            <input class="w-m" bind:value={folderName} placeholder="Name" />
            <select bind:value={folderRoot}>
              {#each roots as r (r.index)}<option value={r.index}>{r.name}</option>{/each}
            </select>
            <input class="w-m mono" bind:value={folderPath} placeholder="sub/folder (empty = root)" />
            <button class="abtn" disabled={!roots.length} onclick={addFolder}>Add</button>
          </div>
          <p class="hint">A slideshow of that folder with a slow pan. Photo roots are set in Media (NAS).</p>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h2>Wallpaper Engine</h2>
          <div class="row">
            <button class="abtn" disabled={busy} onclick={scanWe}>{we ? 'Rescan' : 'Find Wallpaper Engine wallpapers'}</button>
            {#if we?.some((c) => c.supported && !c.imported)}
              <button class="abtn" disabled={busy} onclick={() => (weSel = Object.fromEntries(we!.filter((c) => c.supported && !c.imported).map((c) => [c.path, true])))}>Select all new</button>
            {/if}
            {#if we?.some((c) => c.supported)}<button class="abtn primary" disabled={busy || !Object.values(weSel).some(Boolean)} onclick={importWe}>Import selected</button>{/if}
          </div>
        </div>
        <div class="form">
          <label for="we-dir">Extra folder</label>
          <input id="we-dir" class="w-l mono" bind:value={cfg.wallpaperEngineDir} placeholder="optional: a folder with Wallpaper Engine items (each with project.json)" />
        </div>
        <p class="hint">
          Subscriptions and your own Wallpaper Engine projects are added to the library automatically; Wallpaper Engine draws them full
          screen over the TV during ambient mode (it starts by itself when needed). Their own clocks replace the scene's clock/weather overlay.
          Here you can add Wallpaper Engine's bundled wallpapers, bring back ones you removed, or copy a video/web wallpaper into the TV app
          (plays without Wallpaper Engine, keeps the overlay). Application wallpapers can't be shown.
        </p>
        {#if we}
          {#if !we.length}
            <p class="muted">No Wallpaper Engine items found. Install Wallpaper Engine in Steam and subscribe to wallpapers in its Workshop, or set an extra folder above.</p>
          {:else}
            <div class="wgrid">
              {#each we as c (c.path)}
                <label class="wcard we" class:off={!c.supported}>
                  <div class="wthumb" style:background={`center / cover no-repeat url("/api/decor/we-preview?path=${encodeURIComponent(c.path)}"), #111`}>
                    <span class="pill">{c.type || 'preset'}{c.bundled ? ' · bundled' : ''}{c.imported ? ' · in library' : c.hidden ? ' · removed' : ''}{c.mode ? '' : " · can't show"}</span>
                  </div>
                  <span class="row"><input type="checkbox" disabled={!c.supported} bind:checked={weSel[c.path]} /> <span class="wname">{c.title}</span></span>
                  {#if c.mode === 'copy' && weSel[c.path]}<span class="hint">Will be copied into the TV app</span>{/if}
                </label>
              {/each}
            </div>
          {/if}
        {/if}
      </div>
    {:else if tab === 'playlists'}
      <div class="split">
        <div class="panel list">
          {#each cfg.playlists as p (p.id)}
            <button class="li" class:sel={p.id === plSel} onclick={() => (plSel = p.id)}>{p.name}<span class="muted">{p.items.length} items</span></button>
          {/each}
          <button class="abtn" onclick={addPlaylist}>Add playlist</button>
        </div>
        {#if pl}
          <div class="panel">
            <div class="panel-head">
              <input class="w-m" bind:value={pl.name} aria-label="Playlist name" />
              <div class="row">
                <label class="row"><input type="checkbox" bind:checked={pl.shuffle} /> Shuffle</label>
                <button class="abtn danger" onclick={() => { cfg!.playlists = cfg!.playlists.filter((x) => x.id !== pl.id); plSel = cfg!.playlists[0]?.id ?? null; }}>Delete</button>
              </div>
            </div>
            <table>
              <thead><tr><th></th><th>Wallpaper</th><th>Seconds</th><th></th></tr></thead>
              <tbody>
                {#each pl.items as it, i (i)}
                  <tr>
                    <td class="order">
                      <button class="mini-b" onclick={() => moveIn(pl.items, i, -1)} aria-label="Up">↑</button>
                      <button class="mini-b" onclick={() => moveIn(pl.items, i, 1)} aria-label="Down">↓</button>
                    </td>
                    <td>
                      <select class="w-l" bind:value={it.wallpaperId}>
                        {#each wallpapers as w (w.id)}<option value={w.id}>{w.name} ({w.kind})</option>{/each}
                      </select>
                    </td>
                    <td><input type="number" min="0" class="w-s" bind:value={it.seconds} aria-label="Seconds" /></td>
                    <td><button class="abtn danger" onclick={() => pl.items.splice(i, 1)}>Remove</button></td>
                  </tr>
                {/each}
              </tbody>
            </table>
            <div class="row">
              <button class="abtn" onclick={() => pl.items.push({ wallpaperId: wallpapers[0]?.id ?? 'builtin:drift', seconds: cfg!.defaultSeconds })}>Add item</button>
              <span class="hint">0 seconds = videos play to the end once; other items use the default ({cfg.defaultSeconds} s).</span>
            </div>
          </div>
        {/if}
      </div>
    {:else if tab === 'scenes'}
      <div class="split">
        <div class="panel list">
          {#each cfg.scenes as x (x.id)}
            <button class="li" class:sel={x.id === scSel} onclick={() => (scSel = x.id)}>
              {x.name}
              {#if x.id === cfg.chosenSceneId}<span class="pill ok">your pick</span>{:else if x.id === cfg.defaultSceneId}<span class="pill">default</span>{/if}
            </button>
          {/each}
          <button class="abtn" onclick={addScene}>Add scene</button>
        </div>
        {#if sc}
          <div class="panel">
            <div class="panel-head">
              <input class="w-m" bind:value={sc.name} aria-label="Scene name" />
              <div class="row">
                <button class="abtn" onclick={() => previewScene(sc.id)}>Play on TV</button>
                {#if cfg.chosenSceneId === sc.id}
                  <button class="abtn" onclick={() => (cfg!.chosenSceneId = null)}>Back to rules</button>
                {:else}
                  <button class="abtn" onclick={() => (cfg!.chosenSceneId = sc.id)}>Make my pick</button>
                {/if}
                <button class="abtn" disabled={cfg.defaultSceneId === sc.id} onclick={() => (cfg!.defaultSceneId = sc.id)}>Make default</button>
                <button class="abtn danger" disabled={cfg.scenes.length <= 1} onclick={() => { cfg!.scenes = cfg!.scenes.filter((x) => x.id !== sc.id); scSel = cfg!.scenes[0]?.id ?? null; }}>Delete</button>
              </div>
            </div>
            <div class="form">
              <label for="sc-pl">Content</label>
              <select
                id="sc-pl"
                class="w-l"
                value={sc.playlistId ? `pl:${sc.playlistId}` : `wp:${sc.wallpaperId}`}
                onchange={(e) => {
                  const v = (e.target as HTMLSelectElement).value;
                  if (v.startsWith('pl:')) { sc.playlistId = v.slice(3); sc.wallpaperId = null; }
                  else {
                    sc.wallpaperId = v.slice(3);
                    sc.playlistId = null;
                    // Wallpaper Engine wallpapers often bring their own clock: start without ours (turn it on below).
                    if (wallpapers.find((w) => w.id === sc.wallpaperId)?.kind === 'engine') { sc.clock = 'none'; sc.weather = false; }
                  }
                }}
              >
                <optgroup label="Playlists">
                  {#each cfg.playlists as p (p.id)}<option value={`pl:${p.id}`}>{p.name}</option>{/each}
                </optgroup>
                <optgroup label="Single wallpaper">
                  {#each wallpapers as w (w.id)}<option value={`wp:${w.id}`}>{w.name}</option>{/each}
                </optgroup>
              </select>
              <label for="sc-preset">Picture preset</label>
              <select id="sc-preset" class="w-m" bind:value={sc.presetId}>
                <option value={null}>Leave as is</option>
                {#each s.picture.presets.filter((p) => !p.locked) as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
              </select>
              <p class="hint">Applied while the scene runs; the previous preset comes back when you press a button.</p>
              <label for="sc-clock">Clock</label>
              <select id="sc-clock" class="w-m" bind:value={sc.clock}>
                <option value="none">None</option>
                <option value="small">Small, bottom left</option>
                <option value="large">Large, centred</option>
              </select>
              <span class="k">Weather</span>
              <label class="row"><input type="checkbox" bind:checked={sc.weather} /> Show the temperature and conditions</label>
              <p class="hint">Clock and weather are widgets: they show on top of every wallpaper, Wallpaper Engine ones included. Off by default for a Wallpaper Engine wallpaper, which often has its own.</p>
            </div>
          </div>
        {/if}
      </div>
    {:else if tab === 'rules'}
      <div class="split">
        <div class="panel list">
          <p class="hint">First enabled rule that matches wins; otherwise the default scene plays.</p>
          {#each cfg.rules as r, i (r.id)}
            <div class="li rule" class:sel={r.id === ruSel}>
              <input type="checkbox" bind:checked={r.enabled} aria-label="Enabled" />
              <button class="linkish" onclick={() => (ruSel = r.id)}>
                <span>{r.name}</span>
                <span class="muted small">{summary(r)} → {cfg.scenes.find((x) => x.id === r.sceneId)?.name ?? '?'}</span>
              </button>
              <button class="mini-b" onclick={() => moveIn(cfg!.rules, i, -1)} aria-label="Higher priority">↑</button>
              <button class="mini-b" onclick={() => moveIn(cfg!.rules, i, 1)} aria-label="Lower priority">↓</button>
            </div>
          {/each}
          <button class="abtn" onclick={addRule}>Add rule</button>
        </div>
        {#if ru}
          <div class="panel">
            <div class="panel-head">
              <input class="w-m" bind:value={ru.name} aria-label="Rule name" />
              <button class="abtn danger" onclick={() => { cfg!.rules = cfg!.rules.filter((x) => x.id !== ru.id); ruSel = cfg!.rules[0]?.id ?? null; }}>Delete</button>
            </div>
            <div class="form">
              <label for="ru-scene">Then play</label>
              <select id="ru-scene" class="w-m" bind:value={ru.sceneId}>
                {#each cfg.scenes as x (x.id)}<option value={x.id}>{x.name}</option>{/each}
              </select>
              <span class="k">Time</span>
              <div class="row">
                <input type="checkbox" checked={!!ru.when.time} onchange={(e) => (ru.when.time = (e.target as HTMLInputElement).checked ? { from: '18:00', to: '23:00' } : null)} aria-label="Limit by time" />
                {#if ru.when.time}
                  <input type="time" bind:value={ru.when.time.from} /> to <input type="time" bind:value={ru.when.time.to} />
                {:else}<span class="muted">any time</span>{/if}
              </div>
              <span class="k">Sun</span>
              <div class="chips">{#each SUN as v (v)}<button class="chip" class:on={ru.when.sun?.includes(v)} onclick={() => (ru.when.sun = toggleIn(ru.when.sun, v))}>{v === 'golden' ? 'golden hour' : v}</button>{/each}</div>
              <span class="k">Weekdays</span>
              <div class="chips">{#each DAYS as d, di (d)}<button class="chip" class:on={ru.when.weekdays?.includes(di)} onclick={() => (ru.when.weekdays = toggleIn(ru.when.weekdays, di))}>{d}</button>{/each}</div>
              <span class="k">Weather</span>
              <div class="chips">{#each WEATHER as v (v)}<button class="chip" class:on={ru.when.weather?.includes(v)} onclick={() => (ru.when.weather = toggleIn(ru.when.weather, v))}>{v}</button>{/each}</div>
              <span class="k">Season</span>
              <div class="chips">{#each SEASONS as v (v)}<button class="chip" class:on={ru.when.seasons?.includes(v)} onclick={() => (ru.when.seasons = toggleIn(ru.when.seasons, v))}>{v}</button>{/each}</div>
              <span class="k">Holidays</span>
              <div class="chips">{#each allHolidays as h (h.id)}<button class="chip" class:on={ru.when.holidays?.includes(h.id)} onclick={() => (ru.when.holidays = toggleIn(ru.when.holidays, h.id))}>{h.name}</button>{/each}</div>
              <p class="hint">Nothing selected in a row = any. Within a row, any selected value matches; all rows must match.</p>
            </div>
          </div>
        {/if}
      </div>
    {:else}
      <div class="panel">
        <h2>Idle start</h2>
        <div class="form">
          <span class="k">Ambient after idle</span>
          <div class="row">
            <input type="checkbox" bind:checked={cfg.idle.enabled} aria-label="Enabled" />
            <input type="number" min="1" max="240" class="w-s" bind:value={cfg.idle.minutes} aria-label="Minutes" /> <span class="muted">minutes without input on Home</span>
          </div>
          <p class="hint">Never while video plays, music plays on this TV, an app is in front, or the sleep timer runs. Any button returns to where you were.</p>
          <label for="d-def">Default scene</label>
          <select id="d-def" class="w-m" bind:value={cfg.defaultSceneId}>
            {#each cfg.scenes as x (x.id)}<option value={x.id}>{x.name}</option>{/each}
          </select>
          <label for="d-sec">Default seconds per item</label>
          <input id="d-sec" type="number" min="10" class="w-s" bind:value={cfg.defaultSeconds} />
        </div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <h2>Holidays</h2>
          <button class="abtn" onclick={() => cfg!.holidays.push({ id: uid('hol'), name: 'Birthday', from: '06-01', to: '06-01' })}>Add holiday</button>
        </div>
        <p class="hint">Built in: {builtinHolidays.map((h) => h.name).join(', ')}. Add your own (MM-DD, ranges may cross New Year).</p>
        <table>
          <thead><tr><th>Name</th><th>From</th><th>To</th><th></th></tr></thead>
          <tbody>
            {#each cfg.holidays as h, i (h.id)}
              <tr>
                <td><input class="w-m" bind:value={h.name} aria-label="Name" /></td>
                <td><input class="w-s mono" bind:value={h.from} placeholder="MM-DD" aria-label="From" /></td>
                <td><input class="w-s mono" bind:value={h.to} placeholder="MM-DD" aria-label="To" /></td>
                <td><button class="abtn danger" onclick={() => cfg!.holidays.splice(i, 1)}>Remove</button></td>
              </tr>
            {:else}
              <tr><td colspan="4" class="muted">No custom holidays.</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</div>

<style>
  .tabs {
    display: flex;
    gap: 0.375rem;
  }
  .tabs button {
    height: 2.25rem;
    padding: 0 0.875rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-2);
    background: transparent;
    color: var(--text-2);
    font-weight: 600;
  }
  .tabs button.active {
    border-color: var(--accent);
    color: var(--white);
  }
  .wgrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
    gap: 0.875rem;
  }
  .wcard {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .wcard.we {
    cursor: pointer;
  }
  .wcard.off {
    opacity: 0.45;
  }
  .wthumb {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: var(--r-2);
    border: 1px solid var(--line);
  }
  .wthumb .pill {
    position: absolute;
    left: 0.375rem;
    top: 0.375rem;
    background: rgba(0, 0, 0, 0.55);
  }
  .wname {
    font-weight: 600;
    font-size: 0.875rem;
  }
  .wname-in {
    height: 1.875rem !important;
    font-weight: 600;
  }
  .mini {
    height: 1.75rem;
    align-self: flex-start;
  }
  .split {
    display: grid;
    grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr);
    gap: 1rem;
    align-items: start;
  }
  .list {
    gap: 0.25rem;
  }
  .li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.25rem;
    padding: 0.25rem 0.625rem;
    border: 1px solid transparent;
    border-radius: var(--r-2);
    background: transparent;
    color: var(--text);
    text-align: left;
    font-weight: 500;
  }
  .li.sel {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .rule {
    justify-content: flex-start;
  }
  .linkish {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    border: 0;
    background: transparent;
    color: var(--text);
    text-align: left;
    padding: 0.125rem 0;
  }
  .small {
    font-size: 0.75rem;
  }
  .order {
    white-space: nowrap;
    width: 3.5rem;
  }
  .mini-b {
    width: 1.375rem;
    height: 1.375rem;
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-2);
    font-size: 0.75rem;
    padding: 0;
  }
  .chips {
    display: flex;
    gap: 0.375rem;
    flex-wrap: wrap;
  }
  .chip {
    height: 1.875rem;
    padding: 0 0.625rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-3);
    font-size: 0.8125rem;
    font-weight: 600;
    text-transform: capitalize;
  }
  .chip.on {
    border-color: var(--accent);
    color: var(--white);
    background: var(--accent-soft);
  }
  strong {
    color: var(--text);
  }

  @media (max-width: 760px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
    }
    .tabs {
      overflow-x: auto;
      scrollbar-width: none;
    }
    .tabs button {
      flex: none;
    }
    .wgrid {
      grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    }
  }
</style>
