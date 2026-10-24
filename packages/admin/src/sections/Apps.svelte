<script lang="ts">
  // Apps & art (§5.8, §5.11): tiles, launch settings, and hero art from
  // SteamGridDB or an upload, with a preview of the faded, colour-washed result.
  import { onMount } from 'svelte';
  import type { AppEntry, TvState } from '@tvos/shared';
  import { admin } from '../lib/ctx';

  let { s }: { s: TvState } = $props();
  const { client, toast } = admin();

  type Row = AppEntry & { resolved?: string | null; hero?: { eyebrow: string; line: string }; art?: { hero: string | null; logo: string | null; grid: string | null; colors: string[] } };

  let apps = $state<Row[]>([]);
  let saved = $state('');
  let selId = $state<string | null>(null);
  let query = $state('');
  let games = $state<{ id: number; name: string }[]>([]);
  let gameId = $state<number | null>(null);
  let kind = $state<'hero' | 'logo' | 'grid'>('hero');
  let assets = $state<{ id: number; url: string; thumb: string; width: number; height: number }[]>([]);
  let busy = $state(false);
  let uploadInput: HTMLInputElement | undefined = $state();

  const sel = $derived(apps.find((a) => a.id === selId) ?? null);
  const dirty = $derived(JSON.stringify(strip(apps)) !== saved);

  function strip(list: Row[]): AppEntry[] {
    return list.map(({ resolved: _r, hero: _h, art: _a, ...rest }) => rest);
  }

  async function load(): Promise<void> {
    const res = await client.api<{ apps: Row[] }>('/api/apps');
    // Checkboxes write false into undefined fields; normalise first so "dirty" means a real edit.
    apps = res.apps.map((a) => ({ ...a, keepAlive: !!a.keepAlive, padKeys: !!a.padKeys, hidden: !!a.hidden }));
    saved = JSON.stringify(strip(apps));
    if (!selId && apps[0]) select(apps[0].id);
  }

  function select(id: string): void {
    selId = id;
    const a = apps.find((x) => x.id === id);
    query = a?.artQuery ?? a?.name ?? '';
    games = [];
    assets = [];
    gameId = null;
  }

  function move(i: number, d: number): void {
    const j = i + d;
    if (j < 0 || j >= apps.length) return;
    const next = [...apps];
    [next[i], next[j]] = [next[j], next[i]];
    apps = next;
  }

  function add(type: 'exe' | 'web'): void {
    const id = `${type === 'web' ? 'web' : 'app'}-${Date.now().toString(36)}`;
    apps = [...apps, { id, name: type === 'web' ? 'New shortcut' : 'New app', type, command: '', url: type === 'web' ? 'https://' : undefined, tint: ['#33404f', '#1a2029'], icon: type === 'web' ? 'web' : 'app' }];
    select(id);
  }

  function remove(id: string): void {
    apps = apps.filter((a) => a.id !== id);
    if (selId === id) selId = apps[0]?.id ?? null;
  }

  async function save(): Promise<void> {
    try {
      await client.api('/api/apps', { method: 'PUT', json: { apps: strip(apps) } });
      toast('Apps saved');
      await load();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async function search(): Promise<void> {
    busy = true;
    try {
      games = (await client.api<{ games: { id: number; name: string }[] }>(`/api/art/search?q=${encodeURIComponent(query)}`)).games;
      if (games[0]) await pickGame(games[0].id);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      busy = false;
    }
  }

  async function pickGame(id: number): Promise<void> {
    gameId = id;
    assets = (await client.api<{ assets: typeof assets }>(`/api/art/assets?gameId=${id}&kind=${kind}`)).assets.slice(0, 24);
  }

  async function useAsset(url: string): Promise<void> {
    if (!sel) return;
    busy = true;
    try {
      await client.api(`/api/art/${sel.id}/pick`, { method: 'POST', json: { url, kind } });
      toast(`${kind === 'hero' ? 'Hero' : kind === 'logo' ? 'Logo' : 'Tile'} art updated`);
      await load();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      busy = false;
    }
  }

  async function upload(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file || !sel) return;
    busy = true;
    try {
      const form = new FormData();
      form.append('file', file);
      await client.api(`/api/art/${sel.id}/upload?kind=${kind}`, { method: 'POST', body: form });
      toast('Uploaded and processed');
      await load();
    } catch (err) {
      toast((err as Error).message, 'err');
    } finally {
      busy = false;
      if (uploadInput) uploadInput.value = '';
    }
  }

  async function clearArt(): Promise<void> {
    if (!sel) return;
    await client.api(`/api/art/${sel.id}?kind=${kind}`, { method: 'DELETE' });
    await load();
  }

  $effect(() => {
    void kind;
    if (gameId) void pickGame(gameId);
  });

  function wash(colors: string[], tint?: [string, string]): string {
    const [a, b] = colors.length >= 2 ? colors : (tint ?? ['#333', '#111']);
    return `radial-gradient(ellipse 55% 70% at 80% 30%, ${a}55 0%, transparent 70%), radial-gradient(ellipse 40% 55% at 98% 85%, ${b}66 0%, transparent 72%)`;
  }

  onMount(load);
</script>

<div class="section">
  <div class="panel-head">
    <h1>Apps & art</h1>
    <div class="row">
      <button class="abtn" onclick={() => add('exe')}>Add app</button>
      <button class="abtn" onclick={() => add('web')}>Add web shortcut</button>
      <button class="abtn primary" disabled={!dirty} onclick={save}>Save apps</button>
    </div>
  </div>

  <div class="split">
    <div class="panel list">
      <table>
        <thead><tr><th></th><th>App</th><th>Type</th><th>Status</th></tr></thead>
        <tbody>
          {#each apps as a, i (a.id)}
            <tr class:sel={a.id === selId} onclick={() => select(a.id)}>
              <td class="order">
                <button class="mini" aria-label="Move up" onclick={(e) => { e.stopPropagation(); move(i, -1); }}>↑</button>
                <button class="mini" aria-label="Move down" onclick={(e) => { e.stopPropagation(); move(i, 1); }}>↓</button>
              </td>
              <td><span class="sw" style:background={`linear-gradient(150deg, ${a.tint?.[0] ?? '#333'}, ${a.tint?.[1] ?? '#111'})`}></span>{a.name}{#if a.hidden}<span class="muted"> · hidden</span>{/if}</td>
              <td class="muted">{a.type}</td>
              <td>
                {#if a.type === 'exe' || a.type === 'uwp'}
                  <span class="pill" class:ok={!!a.resolved} class:warn={!a.resolved}>{a.resolved ? 'found' : 'not found'}</span>
                {:else}<span class="pill">built in</span>{/if}
                {#if s.apps.find((t) => t.id === a.id)?.running}<span class="pill ok">running</span>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    {#if sel}
      <div class="col">
        <div class="panel">
          <div class="panel-head">
            <h2>{sel.name}</h2>
            <button class="abtn danger" onclick={() => remove(sel.id)}>Remove</button>
          </div>
          <div class="form">
            <label for="a-name">Name</label>
            <input id="a-name" class="w-m" bind:value={sel.name} />
            <label for="a-type">Type</label>
            <select id="a-type" bind:value={sel.type}>
              <option value="exe">Program (.exe)</option>
              <option value="uwp">Store app (AppUserModelID)</option>
              <option value="web">Web shortcut (kiosk window)</option>
              <option value="url">Web page with toolbar</option>
              <option value="internal">Built in</option>
            </select>
            {#if sel.type === 'exe' || sel.type === 'uwp'}
              <label for="a-cmd">Command</label>
              <input id="a-cmd" class="w-l mono" bind:value={sel.command} placeholder="%LOCALAPPDATA%\Programs\App\app.exe" />
              <p class="hint">{sel.resolved ? `Found: ${sel.resolved}` : 'Not found on this PC. Environment variables like %APPDATA% work.'}</p>
              <label for="a-args">Arguments</label>
              <input id="a-args" class="w-l mono" value={(sel.args ?? []).join(' ')} onchange={(e) => (sel.args = (e.target as HTMLInputElement).value.split(' ').filter(Boolean))} />
              <label for="a-proc">Process names</label>
              <input id="a-proc" class="w-l mono" value={(sel.processNames ?? []).join(', ')} onchange={(e) => (sel.processNames = (e.target as HTMLInputElement).value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))} />
              <p class="hint">Used to recognise the app in front (e.g. stremio.exe).</p>
            {/if}
            {#if sel.type === 'web' || sel.type === 'url' || sel.id === 'browser' || sel.id === 'youtube'}
              <label for="a-url">URL</label>
              <input id="a-url" class="w-l mono" bind:value={sel.url} />
            {/if}
            <span class="k">On Home</span>
            <label class="row"><input type="checkbox" bind:checked={sel.keepAlive} /> Keep running in the background (otherwise it is closed)</label>
            <span class="k">Controller</span>
            <label class="row"><input type="checkbox" bind:checked={sel.padKeys} /> Map the controller to keys while this app is in front</label>
            <span class="k">Tile</span>
            <div class="row">
              <label class="row"><input type="checkbox" bind:checked={sel.hidden} /> Hidden</label>
              <input type="color" value={sel.tint?.[0] ?? '#333333'} onchange={(e) => (sel.tint = [(e.target as HTMLInputElement).value, sel.tint?.[1] ?? '#111111'])} aria-label="Tint start" />
              <input type="color" value={sel.tint?.[1] ?? '#111111'} onchange={(e) => (sel.tint = [sel.tint?.[0] ?? '#333333', (e.target as HTMLInputElement).value])} aria-label="Tint end" />
              <span class="muted">tile colours (when there is no art)</span>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h2>Art</h2>
            <div class="row">
              {#each ['hero', 'logo', 'grid'] as k (k)}
                <button class="abtn" class:primary={kind === k} onclick={() => (kind = k as typeof kind)}>{k === 'hero' ? 'Hero' : k === 'logo' ? 'Logo' : 'Tile'}</button>
              {/each}
            </div>
          </div>

          <div class="preview" style:--wash={wash(sel.art?.colors ?? [], sel.tint)}>
            {#if sel.art?.hero}<img class="art" src={sel.art.hero} alt="" />{/if}
            <div class="wash"></div>
            <div class="fl"></div>
            <div class="fb"></div>
            <div class="txt">
              <span class="eb">{sel.hero?.eyebrow ?? ''}</span>
              <span class="tt">{sel.name}</span>
            </div>
            {#if sel.art?.colors?.length}
              <div class="pal">{#each sel.art.colors as c (c)}<span style:background={c} title={c}></span>{/each}</div>
            {/if}
          </div>
          {#if kind !== 'hero' && (kind === 'logo' ? sel.art?.logo : sel.art?.grid)}
            <img class="current" src={kind === 'logo' ? sel.art?.logo : sel.art?.grid} alt="" />
          {/if}

          <div class="row">
            <input class="w-m" bind:value={query} placeholder="Search SteamGridDB" onkeydown={(e) => e.key === 'Enter' && search()} />
            <button class="abtn" disabled={busy || s.integrations.steamgriddb !== 'connected'} onclick={search}>Search</button>
            <input bind:this={uploadInput} type="file" accept="image/*" hidden onchange={upload} />
            <button class="abtn" disabled={busy} onclick={() => uploadInput?.click()}>Upload…</button>
            <button class="abtn danger" onclick={clearArt}>Remove {kind}</button>
          </div>
          {#if s.integrations.steamgriddb !== 'connected'}
            <p class="hint">Add a SteamGridDB API key in Integrations to search art. Uploads always work.</p>
          {/if}
          {#if games.length}
            <div class="row">
              {#each games.slice(0, 8) as g (g.id)}
                <button class="abtn" class:primary={gameId === g.id} onclick={() => pickGame(g.id)}>{g.name}</button>
              {/each}
            </div>
          {/if}
          {#if assets.length}
            <div class="assets" class:wide={kind !== 'logo'}>
              {#each assets as a (a.id)}
                <button class="asset" disabled={busy} onclick={() => useAsset(a.url)} title={`${a.width}×${a.height}`}>
                  <img src={a.thumb} alt="" loading="lazy" />
                </button>
              {/each}
            </div>
          {:else if gameId}
            <p class="hint">No {kind} art for this entry.</p>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .split {
    display: grid;
    grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
    gap: 1rem;
    align-items: start;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .list {
    padding: 0.5rem;
  }
  tbody tr {
    cursor: pointer;
  }
  .order {
    width: 3.5rem;
    white-space: nowrap;
  }
  .mini {
    width: 1.375rem;
    height: 1.375rem;
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-2);
    font-size: 0.75rem;
    padding: 0;
  }
  .sw {
    display: inline-block;
    width: 0.875rem;
    height: 0.875rem;
    border-radius: 2px;
    margin-right: 0.5rem;
    vertical-align: -2px;
  }
  .preview {
    position: relative;
    aspect-ratio: 16 / 9;
    background: #08090b;
    border-radius: var(--r-2);
    overflow: hidden;
    border: 1px solid var(--line);
  }
  .preview .art {
    position: absolute;
    top: 0;
    right: 0;
    width: 78%;
    height: 80%;
    object-fit: cover;
    object-position: 60% 30%;
  }
  .wash {
    position: absolute;
    inset: 0;
    background: var(--wash);
  }
  .fl {
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, #08090b 0%, rgba(8, 9, 11, 0.94) 24%, rgba(8, 9, 11, 0.4) 56%, rgba(8, 9, 11, 0) 100%);
  }
  .fb {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(8, 9, 11, 0) 0%, rgba(8, 9, 11, 0) 36%, rgba(8, 9, 11, 0.9) 60%, #08090b 80%);
  }
  .txt {
    position: absolute;
    left: 5%;
    top: 24%;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .eb {
    font-size: 0.5625rem;
    font-weight: 600;
    letter-spacing: 0.22em;
    text-transform: uppercase;
    color: var(--accent);
  }
  .tt {
    font-size: 2.5rem;
    font-weight: 600;
    letter-spacing: -0.045em;
    line-height: 1;
  }
  .pal {
    position: absolute;
    right: 0.5rem;
    bottom: 0.5rem;
    display: flex;
    gap: 0.25rem;
  }
  .pal span {
    width: 1rem;
    height: 1rem;
    border-radius: 2px;
    border: 1px solid rgba(255, 255, 255, 0.2);
  }
  .current {
    max-height: 7rem;
    max-width: 100%;
    object-fit: contain;
    align-self: flex-start;
    background: repeating-conic-gradient(#1a1b20 0 25%, #121317 0 50%) 0 0 / 1rem 1rem;
    border-radius: var(--r-2);
  }
  .assets {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.5rem;
  }
  .assets.wide {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .asset {
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    overflow: hidden;
    background: #0b0c0f;
    aspect-ratio: 16 / 9;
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

  @media (max-width: 760px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
    }
    .assets {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .assets.wide {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
