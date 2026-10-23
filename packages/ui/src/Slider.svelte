<script lang="ts">
  import { focusable, type Dir } from './focus';

  interface Props {
    value: number;
    min?: number;
    max?: number;
    step?: number;
    /** Step per D-pad press on the TV. */
    tvStep?: number;
    color?: string;
    label: string;
    disabled?: boolean;
    /** Register with the TV focus engine. */
    tv?: boolean;
    group?: string;
    /** Called continuously while dragging / pressing (callers throttle). */
    oninput: (v: number) => void;
  }

  let { value, min = 0, max = 100, step = 1, tvStep = 5, color = 'var(--accent)', label, disabled = false, tv = false, group, oninput }: Props = $props();

  let local = $state(0);
  let lastLocal = 0;
  let track: HTMLDivElement | undefined = $state();
  let dragging = $state(false);

  // Follow the agent's value unless the user touched the slider very recently.
  $effect(() => {
    const v = value;
    if (Date.now() - lastLocal > 900 && !dragging) local = v;
  });

  const pct = $derived(((local - min) / (max - min || 1)) * 100);

  function set(v: number): void {
    const clamped = Math.max(min, Math.min(max, Math.round(v / step) * step));
    lastLocal = Date.now();
    if (clamped === local) return;
    local = clamped;
    oninput(clamped);
  }

  function fromPointer(e: PointerEvent): void {
    if (!track) return;
    const r = track.getBoundingClientRect();
    set(min + ((e.clientX - r.left) / r.width) * (max - min));
  }

  function down(e: PointerEvent): void {
    if (disabled) return;
    dragging = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    fromPointer(e);
  }

  function move(e: PointerEvent): void {
    if (dragging) fromPointer(e);
  }

  function up(): void {
    dragging = false;
    lastLocal = Date.now();
  }

  function onKey(dir: Dir): boolean {
    if (disabled) return false;
    if (dir === 'left') set(local - tvStep);
    else if (dir === 'right') set(local + tvStep);
    else return false;
    return true;
  }

  function keydown(e: KeyboardEvent): void {
    if (tv) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') set(local - step * 2);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') set(local + step * 2);
    else return;
    e.preventDefault();
  }
</script>

{#snippet body()}
  <div class="track" bind:this={track}>
    <div class="fill" style:width="{pct}%" style:background={color}></div>
    <div class="knob" style:left="{pct}%" style:background={color}></div>
  </div>
{/snippet}

{#if tv}
  <div
    class="slider"
    class:disabled
    role="slider"
    tabindex="-1"
    aria-label={label}
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuenow={local}
    use:focusable={{ group, disabled, onKey }}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
  >
    {@render body()}
  </div>
{:else}
  <div
    class="slider"
    class:disabled
    role="slider"
    tabindex={disabled ? -1 : 0}
    aria-label={label}
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuenow={local}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onkeydown={keydown}
  >
    {@render body()}
  </div>
{/if}

<style>
  .slider {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 1.75rem;
    display: flex;
    align-items: center;
    touch-action: none;
    cursor: pointer;
    border-radius: var(--r-2);
    outline-offset: 0.35rem;
  }
  .slider.disabled {
    opacity: 0.4;
    pointer-events: none;
  }
  .track {
    position: relative;
    width: 100%;
    height: 0.25rem;
    background: rgba(236, 238, 242, 0.16);
    border-radius: 1px;
  }
  .fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 1px;
  }
  .knob {
    position: absolute;
    top: 50%;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 50%;
    transform: translate(-50%, -50%);
    box-shadow: 0 0 0 0.1875rem var(--bg);
    transition: transform var(--t-fast) var(--ease);
  }
  .slider:global(.focused) {
    outline: none;
  }
  .slider:global(.focused) .knob {
    transform: translate(-50%, -50%) scale(1.3);
    box-shadow:
      0 0 0 0.1875rem var(--bg),
      0 0 0 0.3125rem var(--accent);
  }
</style>
