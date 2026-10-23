<script lang="ts">
  // Dev "virtual panel" (§9): while the agent talks to the mock panel, show on
  // screen what the real PH55 would do: backlight, colour tone, input, PiP, power.
  import type { TvState } from '@tvos/shared';

  let { s }: { s: TvState } = $props();

  const p = $derived(s.panel);
  const dim = $derived(Math.max(0, 0.72 * (1 - p.backlight / 100)));
  const warm = $derived(p.colorTone === 'warm2' ? 0.22 : p.colorTone === 'warm1' ? 0.12 : p.colorTone === 'off' && p.colorTemp && p.colorTemp < 60 ? (60 - p.colorTemp) / 120 : 0);
  const cool = $derived(p.colorTone === 'cool2' ? 0.16 : p.colorTone === 'cool1' ? 0.08 : 0);
  const pipW = $derived(p.pip.size === 'large' ? 36 : p.pip.size === 'medium' ? 28 : 20);
</script>

<div class="vp" aria-hidden="true">
  <div class="dim" style:opacity={dim}></div>
  <div class="warm" style:opacity={warm}></div>
  <div class="cool" style:opacity={cool}></div>

  {#if p.input === 'game'}
    <div class="input">
      <span class="tag">HDMI 2</span>
      <span>Gaming PC</span>
      <small>The panel shows the other input here (mock)</small>
    </div>
  {/if}

  {#if p.pip.on}
    <div class="pip {p.pip.corner}" style:width="{pipW}%">
      <span>{p.input === 'game' ? 'Media PC' : 'HDMI 2'}</span>
    </div>
  {/if}

  {#if p.power === 'off'}
    <div class="off"><span>Panel off · mock</span></div>
  {/if}

  <div class="badge">Mock panel · backlight {p.backlight} · {p.colorTone}</div>
</div>

<style>
  .vp {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .dim,
  .warm,
  .cool,
  .off,
  .input {
    position: absolute;
    inset: 0;
    transition: opacity 400ms var(--ease);
  }
  .dim {
    background: #000;
  }
  .warm {
    background: #ff8a2a;
    mix-blend-mode: multiply;
  }
  .cool {
    background: #6aa8ff;
    mix-blend-mode: multiply;
  }
  .input {
    background: radial-gradient(ellipse at 50% 40%, #1d2a4a, #05060a 70%);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    font-size: 3rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }
  .input small {
    font-size: 1.125rem;
    font-weight: 400;
    letter-spacing: 0;
    color: var(--text-3);
  }
  .tag {
    font-size: 1rem;
    letter-spacing: 0.2em;
    color: var(--accent);
  }
  .pip {
    position: absolute;
    aspect-ratio: 16 / 9;
    background: linear-gradient(135deg, #2b3550, #0e1120);
    border: 1px solid var(--line-strong);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.25rem;
    color: var(--text-2);
  }
  .pip.tl {
    top: 3%;
    left: 2%;
  }
  .pip.tr {
    top: 3%;
    right: 2%;
  }
  .pip.bl {
    bottom: 3%;
    left: 2%;
  }
  .pip.br {
    bottom: 3%;
    right: 2%;
  }
  .off {
    background: #000;
    display: flex;
    align-items: flex-end;
    justify-content: flex-start;
    padding: 2rem;
    color: rgba(236, 238, 242, 0.25);
    font-size: 0.875rem;
  }
  .badge {
    position: absolute;
    left: 1.25rem;
    bottom: 0.75rem;
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    color: rgba(236, 238, 242, 0.32);
  }
</style>
