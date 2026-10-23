<script lang="ts">
  // Blue light schedule (§5.5): panel colour tone/temperature from sunset to a morning time.
  import { onMount } from 'svelte';
  import type { TvState } from '@tvos/shared';
  import { admin } from '../lib/ctx';

  let { s }: { s: TvState } = $props();
  const { client, toast } = admin();

  let night = $state<any>(null);
  let saved = $state('');
  const dirty = $derived(night && JSON.stringify(night) !== saved);
  let fromMode = $state<'sunset' | 'time'>('sunset');
  let toMode = $state<'sunrise' | 'time'>('time');

  async function load(): Promise<void> {
    const r = await client.api<{ night: any }>('/api/night');
    night = r.night;
    saved = JSON.stringify(r.night);
    fromMode = night.from === 'sunset' ? 'sunset' : 'time';
    toMode = night.to === 'sunrise' ? 'sunrise' : 'time';
  }

  async function save(): Promise<void> {
    if (fromMode === 'sunset') night.from = 'sunset';
    else if (night.from === 'sunset') night.from = '20:00';
    if (toMode === 'sunrise') night.to = 'sunrise';
    else if (night.to === 'sunrise') night.to = '07:00';
    try {
      await client.api('/api/night', { method: 'PUT', json: $state.snapshot(night) });
      saved = JSON.stringify(night);
      toast('Blue light schedule saved');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async function clearOverride(): Promise<void> {
    night.override = null;
    await save();
  }

  onMount(load);
</script>

<div class="section">
  <div class="panel-head">
    <h1>Blue light</h1>
    <button class="abtn primary" disabled={!dirty} onclick={save}>Save</button>
  </div>

  <div class="panel">
    <div class="panel-head">
      <h2>Now</h2>
      <span class="pill" class:warn={s.night.active}>{s.night.active ? 'filter on' : 'filter off'}</span>
    </div>
    <p class="muted">{s.night.note}</p>
    {#if s.night.override}
      <div class="row">
        <span>Manual override: {s.night.override.state} until {new Date(s.night.override.until).toLocaleString()}</span>
        <button class="abtn" onclick={clearOverride}>Back to schedule</button>
      </div>
    {/if}
  </div>

  {#if night}
    <div class="panel">
      <h2>Schedule</h2>
      <div class="form">
        <span class="k">Automatic</span>
        <label class="row"><input type="checkbox" bind:checked={night.enabled} /> Turn on automatically</label>
        <span class="k">From</span>
        <div class="row">
          <select bind:value={fromMode}>
            <option value="sunset">Sunset</option>
            <option value="time">A fixed time</option>
          </select>
          {#if fromMode === 'time'}<input type="time" value={night.from === 'sunset' ? '20:00' : night.from} onchange={(e) => (night.from = (e.target as HTMLInputElement).value)} />{/if}
          <span class="muted">today: {s.night.window?.start ?? '—'}</span>
        </div>
        <span class="k">Until</span>
        <div class="row">
          <select bind:value={toMode}>
            <option value="time">A fixed time</option>
            <option value="sunrise">Sunrise</option>
          </select>
          {#if toMode === 'time'}<input type="time" value={night.to === 'sunrise' ? '07:00' : night.to} onchange={(e) => (night.to = (e.target as HTMLInputElement).value)} />{/if}
          <span class="muted">next: {s.night.window?.end ?? '—'}</span>
        </div>
        <span class="k">Method</span>
        <select class="w-l" bind:value={night.method}>
          <option value="tone">Panel colour tone (Warm 1 / Warm 2)</option>
          <option value="temperature">Colour temperature (6500 K → 2800 K, if the panel supports it)</option>
        </select>
        <label for="n-w">Warmth</label>
        <div class="row">
          <input id="n-w" type="range" min="0" max="100" bind:value={night.warmth} style="width: 20rem; accent-color: var(--night)" />
          <span class="num">{night.warmth}</span>
          <span class="muted">→ {s.night.warmthLabel}</span>
        </div>
        <p class="hint">Location for sunset comes from General. Toggling the filter off in the Quick panel means “off until tomorrow”.</p>
      </div>
    </div>
  {/if}
</div>
