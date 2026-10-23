<script lang="ts">
  // Picture preset editor with live preview (§5.6, §5.8): every change goes to the
  // panel immediately so presets can be tuned by eye; Save or Revert.
  import { onMount } from 'svelte';
  import { COLOR_TEMPS, COLOR_TONES, PICTURE_MODES, type Preset, type TvState } from '@tvos/shared';
  import { admin, debounce } from '../lib/ctx';

  let { s }: { s: TvState } = $props();
  const { client, toast } = admin();

  let presets = $state<Preset[]>([]);
  let saved = $state('');
  let selId = $state('standard');
  let live = $state(true);
  let previewing = $state(false);

  const sel = $derived(presets.find((p) => p.id === selId) ?? presets[0]);
  const dirty = $derived(JSON.stringify(presets) !== saved);

  async function load(): Promise<void> {
    const res = await client.api<{ presets: Preset[]; active: string }>('/api/presets');
    presets = res.presets;
    saved = JSON.stringify(res.presets);
    if (!presets.some((p) => p.id === selId)) selId = res.active;
  }

  const sendPreview = debounce(async () => {
    if (!live || !sel) return;
    try {
      await client.api('/api/presets/preview', { method: 'POST', json: { presetId: sel.id, panel: $state.snapshot(sel.panel) } });
      previewing = true;
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }, 90);

  function changed(): void {
    sendPreview();
  }

  async function save(): Promise<void> {
    try {
      await client.api('/api/presets', { method: 'PUT', json: { presets: $state.snapshot(presets) } });
      saved = JSON.stringify(presets);
      previewing = false;
      toast('Presets saved · backup created');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async function revert(): Promise<void> {
    presets = JSON.parse(saved);
    await client.api('/api/presets/revert', { method: 'POST' });
    previewing = false;
  }

  const SLIDERS: { key: 'backlight' | 'contrast' | 'brightness' | 'sharpness' | 'color' | 'tint'; name: string; hint?: string }[] = [
    { key: 'backlight', name: 'Backlight', hint: 'MDC manual lamp (real panel brightness)' },
    { key: 'contrast', name: 'Contrast' },
    { key: 'brightness', name: 'Brightness', hint: 'Black level' },
    { key: 'sharpness', name: 'Sharpness' },
    { key: 'color', name: 'Colour' },
    { key: 'tint', name: 'Tint (G/R)' },
  ];

  onMount(() => {
    void load();
    return () => {
      if (previewing) void client.api('/api/presets/revert', { method: 'POST' });
    };
  });
</script>

<div class="section">
  <div class="panel-head">
    <h1>Picture presets</h1>
    <div class="row">
      <label class="row"><input type="checkbox" bind:checked={live} /> Live preview on the panel</label>
      <button class="abtn" disabled={!dirty && !previewing} onclick={revert}>Revert</button>
      <button class="abtn primary" disabled={!dirty} onclick={save}>Save presets</button>
    </div>
  </div>

  {#if !s.panel.online}<p class="hint warn">The panel is offline: preview falls back to Windows gamma for backlight only.</p>{/if}

  <div class="tabs">
    {#each presets as p (p.id)}
      <button class:active={p.id === selId} onclick={() => (selId = p.id)}>
        {p.name}
        {#if s.picture.preset === p.id}<span class="pill ok">active</span>{/if}
        {#if p.locked}<span class="pill">HDMI 2</span>{/if}
      </button>
    {/each}
  </div>

  {#if sel}
    <div class="panel">
      <div class="form">
        <label for="p-name">Name</label>
        <input id="p-name" class="w-m" bind:value={sel.name} />
        {#if sel.locked}
          <span class="k">Low latency</span>
          <span><strong>Always on</strong> <span class="muted">(required for HDMI 2; the Game preset is bound to the gaming PC input)</span></span>
        {/if}
        {#each SLIDERS as sl (sl.key)}
          <label for={'p-' + sl.key}>{sl.name}</label>
          <div class="row slider">
            <input id={'p-' + sl.key} type="range" min="0" max="100" bind:value={sel.panel[sl.key]} oninput={changed} />
            <input type="number" min="0" max="100" class="w-s" bind:value={sel.panel[sl.key]} onchange={changed} aria-label={sl.name} />
            {#if sl.hint}<span class="muted">{sl.hint}</span>{/if}
          </div>
        {/each}
        <label for="p-tone">Colour tone</label>
        <select id="p-tone" class="w-m" bind:value={sel.panel.colorTone} onchange={changed}>
          {#each COLOR_TONES as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
        </select>
        {#if sel.panel.colorTone === 'off'}
          <label for="p-temp">Colour temperature</label>
          <select id="p-temp" class="w-m" bind:value={sel.panel.colorTemp} onchange={changed}>
            {#each COLOR_TEMPS as t (t)}<option value={t}>{t * 100} K</option>{/each}
          </select>
        {/if}
        <label for="p-mode">Picture mode</label>
        <select id="p-mode" class="w-l" bind:value={sel.panel.pictureMode} onchange={changed}>
          <option value={null}>Leave as is</option>
          {#each PICTURE_MODES as m (m.code)}<option value={m.code}>{m.name} (0x{m.code.toString(16).padStart(2, '0')})</option>{/each}
        </select>
        <p class="hint">Which picture modes the PH55 accepts must be verified on the unit; unsupported codes are refused (NAK) and logged.</p>
        <span class="k">Blue light</span>
        <span class="muted">While the blue light filter is active, its colour tone overrides the preset's.</span>
      </div>
    </div>
  {/if}
</div>

<style>
  .tabs {
    display: flex;
    gap: 0.375rem;
    flex-wrap: wrap;
  }
  .tabs button {
    height: 2.25rem;
    padding: 0 0.875rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-2);
    background: transparent;
    color: var(--text-2);
    display: inline-flex;
    gap: 0.5rem;
    align-items: center;
    font-weight: 600;
  }
  .tabs button.active {
    border-color: var(--accent);
    color: var(--white);
  }
  .slider input[type='range'] {
    width: 22rem;
    accent-color: var(--accent);
  }
  .warn {
    color: var(--night-2);
  }
</style>
