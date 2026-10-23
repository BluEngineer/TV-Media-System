<script lang="ts">
  // Accent colour picker (§5.22): presets + hue/saturation/lightness + hex,
  // with a live preview of text on the accent (auto-contrast).
  import { ACCENT_PRESETS, accentForeground, contrastRatio, hexToHsl, hslToHex, normalizeHex } from '@tvos/shared';
  import { focusable } from './focus';
  import Slider from './Slider.svelte';

  interface Props {
    value: string;
    tv?: boolean;
    /** Called while picking (throttle upstream if needed). */
    onpick: (hex: string) => void;
  }

  let { value, tv = false, onpick }: Props = $props();

  let hsl = $state({ h: 0, s: 0, l: 0 });
  let hex = $state('');
  let lastLocal = 0;

  $effect(() => {
    const v = normalizeHex(value) ?? '#C6F432';
    if (Date.now() - lastLocal < 1000) return;
    hsl = hexToHsl(v);
    hex = v;
  });

  function emit(next: string): void {
    lastLocal = Date.now();
    hex = next;
    onpick(next);
  }

  function setHsl(part: 'h' | 's' | 'l', v: number): void {
    hsl = { ...hsl, [part]: v };
    emit(hslToHex(hsl));
  }

  function pickPreset(p: string): void {
    hsl = hexToHsl(p);
    emit(p);
  }

  function typed(e: Event): void {
    const n = normalizeHex((e.target as HTMLInputElement).value);
    if (n) {
      hsl = hexToHsl(n);
      emit(n);
    }
  }

  const fg = $derived(accentForeground(hex || '#C6F432'));
  const ratio = $derived(contrastRatio(hex || '#C6F432', fg));
  const hueTrack = 'linear-gradient(90deg,#f33,#f93,#ff3,#3f3,#3ff,#33f,#f3f,#f33)';
</script>

<div class="picker">
  <div class="presets">
    {#each ACCENT_PRESETS as p (p)}
      <button
        class="swatch"
        class:sel={hex.toUpperCase() === p.toUpperCase()}
        style:background={p}
        aria-label={'Accent ' + p}
        tabindex={tv ? -1 : 0}
        use:focusable={{ enabled: tv, group: 'accent-presets', onSelect: () => pickPreset(p) }}
        onclick={() => pickPreset(p)}
      ></button>
    {/each}
    <div class="preview" style:background={hex} style:color={fg}>Aa · {ratio.toFixed(1)}:1</div>
  </div>
  <div class="rows">
    <div class="r">
      <span>Hue</span>
      <div class="hue" style:--track={hueTrack}>
        <Slider {tv} group="accent-h" label="Hue" min={0} max={360} tvStep={10} color={hex} value={Math.round(hsl.h)} oninput={(v) => setHsl('h', v)} />
      </div>
    </div>
    <div class="r">
      <span>Saturation</span>
      <Slider {tv} group="accent-s" label="Saturation" color={hex} value={Math.round(hsl.s)} oninput={(v) => setHsl('s', v)} />
    </div>
    <div class="r">
      <span>Lightness</span>
      <Slider {tv} group="accent-l" label="Lightness" color={hex} value={Math.round(hsl.l)} oninput={(v) => setHsl('l', v)} />
    </div>
    {#if !tv}
      <label class="r">
        <span>Hex</span>
        <input class="hex" value={hex} maxlength="7" spellcheck="false" autocomplete="off" onchange={typed} />
      </label>
    {/if}
  </div>
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .presets {
    display: flex;
    gap: 0.625rem;
    align-items: center;
  }
  .swatch {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: var(--r-3);
    border: 1px solid var(--line-strong);
    padding: 0;
  }
  .swatch.sel {
    box-shadow:
      0 0 0 2px var(--bg),
      0 0 0 4px var(--text);
  }
  .preview {
    margin-left: auto;
    height: 2.75rem;
    padding: 0 0.875rem;
    white-space: nowrap;
    display: flex;
    align-items: center;
    border-radius: var(--r-2);
    font-weight: 600;
    font-size: 0.875rem;
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .r {
    display: grid;
    grid-template-columns: 6.5rem 1fr;
    align-items: center;
    gap: 0.75rem;
    font-size: 0.875rem;
    color: var(--text-2);
  }
  .hue {
    display: flex;
  }
  .hue :global(.track) {
    background: var(--track) !important;
  }
  .hue :global(.fill) {
    background: transparent !important;
  }
  .hex {
    height: 2.5rem;
    padding: 0 0.75rem;
    border-radius: var(--r-2);
    border: 1px solid var(--line-strong);
    background: transparent;
    font-variant-numeric: tabular-nums;
    text-transform: uppercase;
    width: 8rem;
  }
</style>
