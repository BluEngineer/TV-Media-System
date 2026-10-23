<script lang="ts">
  // Trackpad (relative pointer, tap = click, two-finger tap = right click,
  // two-finger drag = scroll) and Keyboard (the phone's native keyboard; text
  // streams to the focused field on the TV). Deltas are batched per frame.
  import { Icon, perFrame, type AgentClient } from '@tvos/ui';
  import { buzz } from '../lib/press';

  let { client }: { client: AgentClient } = $props();

  let mode = $state<'pad' | 'keys'>('pad');

  // ───── Trackpad ─────
  interface P {
    x: number;
    y: number;
    sx: number;
    sy: number;
    t: number;
  }
  const pts = new Map<number, P>();
  let acc = { dx: 0, dy: 0 };
  let accScroll = 0;
  let moved = 0;
  let twoFingerStart = 0;
  let maxPointers = 0;
  let lastMove = 0;

  const flushMove = perFrame(() => {
    if (acc.dx || acc.dy) client.send({ t: 'pointer.move', dx: Math.round(acc.dx * 100) / 100, dy: Math.round(acc.dy * 100) / 100 });
    acc = { dx: 0, dy: 0 };
  });
  const flushScroll = perFrame(() => {
    if (accScroll) client.send({ t: 'pointer.scroll', dy: Math.round(accScroll) });
    accScroll = 0;
  });

  function down(e: PointerEvent): void {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
    if (pts.size === 1) {
      moved = 0;
      maxPointers = 1;
    }
    if (pts.size === 2) twoFingerStart = performance.now();
    maxPointers = Math.max(maxPointers, pts.size);
  }

  function move(e: PointerEvent): void {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (pts.size >= 2) {
      // Two-finger drag scrolls (average of both fingers: use this finger's share).
      accScroll -= dy / pts.size;
      flushScroll(0);
      return;
    }
    const now = performance.now();
    const dt = Math.max(1, now - (lastMove || now - 16));
    lastMove = now;
    const speed = Math.hypot(dx, dy) / dt; // px per ms
    const gain = 1 + Math.min(speed * 1.4, 2.6); // simple acceleration curve
    acc.dx += dx * gain;
    acc.dy += dy * gain;
    flushMove(0);
  }

  function up(e: PointerEvent): void {
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (!p || pts.size > 0) return;
    const dur = performance.now() - p.t;
    if (moved < 10 && dur < 260) {
      buzz();
      client.send({ t: 'pointer.click', button: maxPointers >= 2 && performance.now() - twoFingerStart < 400 ? 'right' : 'left' });
    }
    lastMove = 0;
  }

  // ───── Keyboard ─────
  let text = $state('');
  let last = '';

  function onInput(): void {
    const next = text;
    let p = 0;
    while (p < last.length && p < next.length && last[p] === next[p]) p++;
    const removed = last.length - p;
    const added = next.slice(p);
    for (let i = 0; i < removed; i++) client.send({ t: 'remote.key', key: 'backspace' });
    if (added) client.send({ t: 'remote.text', text: added });
    last = next;
    if (next.length > 300) {
      text = '';
      last = '';
    }
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      client.send({ t: 'remote.key', key: 'enter' });
      text = '';
      last = '';
    } else if (e.key === 'Backspace' && !text) {
      client.send({ t: 'remote.key', key: 'backspace' });
    }
  }

  function special(k: 'enter' | 'backspace' | 'tab' | 'escape' | 'space'): void {
    buzz();
    client.send({ t: 'remote.key', key: k });
  }
</script>

<div class="screen">
  <div class="seg">
    <button class:sel={mode === 'pad'} onclick={() => (mode = 'pad')}><Icon name="touch" size="1.125rem" />Trackpad</button>
    <button class:sel={mode === 'keys'} onclick={() => (mode = 'keys')}><Icon name="keyboard" size="1.125rem" />Keyboard</button>
  </div>

  {#if mode === 'pad'}
    <div class="pad" role="application" aria-label="Trackpad" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
      <span class="hint">Tap to click · two fingers: right click, drag to scroll</span>
    </div>
    <div class="buttons">
      <button class="pbtn" onclick={() => { buzz(); client.send({ t: 'pointer.click', button: 'left' }); }}>Left click</button>
      <button class="pbtn" onclick={() => { buzz(); client.send({ t: 'pointer.click', button: 'right' }); }}>Right click</button>
    </div>
  {:else}
    <label class="kb">
      <span class="h-label">Types into the focused field on the TV</span>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="field big"
        bind:value={text}
        oninput={onInput}
        onkeydown={onKeyDown}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="send"
        autofocus
        placeholder="Start typing…"
      />
    </label>
    <div class="keys">
      <button class="pbtn" onclick={() => special('backspace')}>⌫ Backspace</button>
      <button class="pbtn" onclick={() => special('enter')}>Enter</button>
      <button class="pbtn" onclick={() => special('tab')}>Tab</button>
      <button class="pbtn" onclick={() => special('space')}>Space</button>
      <button class="pbtn" onclick={() => special('escape')}>Esc</button>
      <button class="pbtn" onclick={() => { text = ''; last = ''; }}>Clear field</button>
    </div>
  {/if}
</div>

<style>
  .seg {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-3);
    overflow: hidden;
  }
  .seg button {
    height: 2.75rem;
    border: 0;
    background: transparent;
    color: var(--text-3);
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
  }
  .seg button.sel {
    background: var(--surface-2);
    color: var(--text);
  }
  .pad {
    height: min(58dvh, 30rem);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-4);
    background:
      radial-gradient(circle at 50% 50%, rgba(236, 238, 242, 0.04), transparent 70%),
      var(--surface);
    touch-action: none;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding-bottom: 1rem;
  }
  .hint {
    font-size: 0.75rem;
    color: var(--text-4);
    pointer-events: none;
  }
  .buttons {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .buttons .pbtn {
    height: 3.25rem;
  }
  .kb {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
  .big {
    height: 3.5rem;
    font-size: 1.125rem;
  }
  .keys {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.5rem;
  }
</style>
