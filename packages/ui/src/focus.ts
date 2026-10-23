// Spatial focus engine for D-pad / controller navigation (§5.3).
// Elements opt in with the `focusable` action; `focusLayer` scopes focus to a
// panel (e.g. the Quick panel) and restores the previous focus when it closes.
// Groups remember their last focused element, so moving back into a row lands
// where you left it.

import { writable } from 'svelte/store';

export type Dir = 'up' | 'down' | 'left' | 'right';

export interface FocusOptions {
  id?: string;
  group?: string;
  disabled?: boolean;
  autofocus?: boolean;
  /** Entering this group from another one (with nothing remembered) lands here, not on the nearest element. */
  preferred?: boolean;
  onSelect?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** Return true to consume a direction (sliders use left/right). */
  onKey?: (dir: Dir) => boolean;
  /** Return true to consume "back" while focused (e.g. close an inline editor). */
  onBack?: () => boolean;
}

interface Layer {
  el: HTMLElement;
  restore: HTMLElement | null;
}

class FocusManager {
  private items = new Map<HTMLElement, FocusOptions>();
  private layers: Layer[] = [];
  private lastInGroup = new Map<string, HTMLElement>();
  current: HTMLElement | null = null;
  readonly focusedId = writable<string | null>(null);

  register(el: HTMLElement, opts: FocusOptions): void {
    this.items.set(el, opts);
    el.dataset.focusable = 'true';
    if (opts.autofocus && (!this.current || !this.inScope(this.current))) queueMicrotask(() => this.focus(el));
  }

  update(el: HTMLElement, opts: FocusOptions): void {
    this.items.set(el, opts);
    if (opts.disabled && this.current === el) this.current.dataset.focused = 'false';
  }

  unregister(el: HTMLElement): void {
    this.items.delete(el);
    for (const [g, e] of this.lastInGroup) if (e === el) this.lastInGroup.delete(g);
    if (this.current === el) {
      this.current = null;
      queueMicrotask(() => {
        if (!this.current) this.focusFirst();
      });
    }
  }

  pushLayer(el: HTMLElement): void {
    this.layers.push({ el, restore: this.current });
    queueMicrotask(() => {
      if (!this.current || !el.contains(this.current)) this.focusFirst();
    });
  }

  popLayer(el: HTMLElement): void {
    const i = this.layers.findIndex((l) => l.el === el);
    if (i < 0) return;
    const [layer] = this.layers.splice(i, 1);
    if (layer.restore && this.items.has(layer.restore)) this.focus(layer.restore);
    else queueMicrotask(() => this.focusFirst());
  }

  /**
   * Releases a layer right away while its element is still animating out:
   * focus returns to where it was and nothing inside can be focused any more.
   */
  closeLayer(el: HTMLElement): void {
    this.closing.add(el);
    for (const layer of [...this.layers].reverse()) if (el.contains(layer.el)) this.popLayer(layer.el);
  }

  private closing = new WeakSet<HTMLElement>();

  private inClosing(el: HTMLElement): boolean {
    for (let p: HTMLElement | null = el; p; p = p.parentElement) if (this.closing.has(p)) return true;
    return false;
  }

  private scope(): HTMLElement | null {
    return this.layers.length ? this.layers[this.layers.length - 1].el : null;
  }

  private inScope(el: HTMLElement): boolean {
    const s = this.scope();
    return !s || s.contains(el);
  }

  private visible(el: HTMLElement): boolean {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }

  candidates(): HTMLElement[] {
    return [...this.items.entries()].filter(([el, o]) => !o.disabled && this.inScope(el) && this.visible(el) && !this.inClosing(el)).map(([el]) => el);
  }

  focus(el: HTMLElement | null, opts: { scroll?: boolean } = {}): void {
    if (!el || el === this.current) return;
    const prev = this.current;
    if (prev) {
      prev.dataset.focused = 'false';
      prev.classList.remove('focused');
      this.items.get(prev)?.onBlur?.();
    }
    this.current = el;
    el.dataset.focused = 'true';
    el.classList.add('focused');
    const o = this.items.get(el);
    if (o?.group) this.lastInGroup.set(o.group, el);
    this.focusedId.set(o?.id ?? null);
    if (opts.scroll !== false) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    o?.onFocus?.();
  }

  /** Mouse: focuses an element under the pointer, if it can take focus right now. */
  hover(el: HTMLElement): void {
    const o = this.items.get(el);
    if (!o || o.disabled || !this.inScope(el) || this.inClosing(el)) return;
    this.focus(el);
  }

  focusById(id: string): boolean {
    for (const [el, o] of this.items) {
      if (o.id === id && !o.disabled && this.inScope(el)) {
        this.focus(el);
        return true;
      }
    }
    return false;
  }

  focusFirst(): void {
    const c = this.candidates();
    if (!c.length) return;
    const auto = c.find((el) => this.items.get(el)?.autofocus);
    if (auto) return this.focus(auto);
    c.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return ra.top - rb.top || ra.left - rb.left;
    });
    this.focus(c[0]);
  }

  /** Moves focus in a direction. Returns false when nothing lies that way. */
  move(dir: Dir): boolean {
    const cur = this.current;
    if (!cur || !this.items.has(cur) || !this.inScope(cur) || !this.visible(cur)) {
      this.focusFirst();
      return true;
    }
    if (this.items.get(cur)?.onKey?.(dir)) return true;
    const best = this.nearest(cur, dir);
    if (!best) return false;
    const bestGroup = this.items.get(best)?.group;
    const curGroup = this.items.get(cur)?.group;
    if (bestGroup && bestGroup !== curGroup) {
      const remembered = this.lastInGroup.get(bestGroup);
      const candidates = this.candidates();
      if (remembered && remembered !== best && candidates.includes(remembered)) {
        this.focus(remembered);
        return true;
      }
      if (!remembered) {
        const preferred = candidates.find((el) => {
          const o = this.items.get(el);
          return o?.group === bestGroup && o.preferred;
        });
        if (preferred) {
          this.focus(preferred);
          return true;
        }
      }
    }
    this.focus(best);
    return true;
  }

  private nearest(cur: HTMLElement, dir: Dir): HTMLElement | null {
    const a = cur.getBoundingClientRect();
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const el of this.candidates()) {
      if (el === cur || el.contains(cur) || cur.contains(el)) continue;
      const b = el.getBoundingClientRect();
      let primary: number;
      let overlap: number;
      let ortho: number;
      if (dir === 'left' || dir === 'right') {
        primary = dir === 'right' ? b.left - a.right : a.left - b.right;
        if (dir === 'right' ? b.left + b.width / 2 <= a.left + a.width / 2 + 1 : b.left + b.width / 2 >= a.left + a.width / 2 - 1) continue;
        overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        ortho = Math.abs(a.top + a.height / 2 - (b.top + b.height / 2));
      } else {
        primary = dir === 'down' ? b.top - a.bottom : a.top - b.bottom;
        if (dir === 'down' ? b.top + b.height / 2 <= a.top + a.height / 2 + 1 : b.top + b.height / 2 >= a.top + a.height / 2 - 1) continue;
        overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        ortho = Math.abs(a.left + a.width / 2 - (b.left + b.width / 2));
      }
      const gap = Math.max(0, primary);
      // Aligned candidates (overlapping projection) win clearly over diagonal ones.
      const score = gap + (overlap > 0 ? ortho * 0.3 : ortho * 2 + 400);
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  select(): void {
    const cur = this.current;
    if (!cur) return this.focusFirst();
    const o = this.items.get(cur);
    if (o?.onSelect) o.onSelect();
    else cur.click();
  }

  /** Lets the focused element consume "back" first. */
  back(): boolean {
    const cur = this.current;
    return !!(cur && this.items.get(cur)?.onBack?.());
  }

  get layerCount(): number {
    return this.layers.length;
  }
}

export const focus = new FocusManager();

// Mouse: the pointer has to rest briefly on an element before it takes focus,
// so sweeping across a row (whose tiles grow when focused) doesn't make it jump.
const HOVER_DWELL_MS = 120;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
let hoverTarget: HTMLElement | null = null;

/**
 * Svelte action: `<button use:focusable={{ onSelect }}>`. Pass `enabled: false`
 * to opt out (shared components that also render on the phone).
 * With a mouse, resting on an element focuses it and a click selects it.
 */
export function focusable(node: HTMLElement, opts: FocusOptions & { enabled?: boolean } = {}) {
  let current = opts;
  let registered = false;

  const onClick = (e: MouseEvent) => {
    focus.hover(node);
    if (!current.onSelect || current.disabled) return;
    // onSelect is the action; keep a duplicate onclick on the same element from running too.
    e.stopPropagation();
    current.onSelect();
  };
  const onPointerMove = (e: PointerEvent) => {
    // Chromium sends zero-movement moves when layout shifts under a still pointer; ignore those.
    if (e.pointerType !== 'mouse' || (!e.movementX && !e.movementY)) return;
    if (hoverTarget === node || focus.current === node) return;
    hoverTarget = node;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (hoverTarget === node) focus.hover(node);
    }, HOVER_DWELL_MS);
  };
  const onPointerLeave = () => {
    if (hoverTarget !== node) return;
    hoverTarget = null;
    clearTimeout(hoverTimer);
  };

  const attach = (o: FocusOptions) => {
    focus.register(node, o);
    node.addEventListener('click', onClick);
    node.addEventListener('pointermove', onPointerMove);
    node.addEventListener('pointerleave', onPointerLeave);
    registered = true;
  };
  const detach = () => {
    focus.unregister(node);
    node.removeEventListener('click', onClick);
    node.removeEventListener('pointermove', onPointerMove);
    node.removeEventListener('pointerleave', onPointerLeave);
    onPointerLeave();
    registered = false;
  };

  if (opts.enabled !== false) attach(opts);
  return {
    update(next: FocusOptions & { enabled?: boolean }) {
      current = next;
      const want = next.enabled !== false;
      if (want && !registered) attach(next);
      else if (!want && registered) detach();
      else if (want) focus.update(node, next);
    },
    destroy() {
      if (registered) detach();
    },
  };
}

/**
 * Svelte action: confines focus to this element while it is mounted. For
 * animated overlays, call releaseLayer() when closing so focus doesn't wait
 * for the outro transition to finish.
 */
export function focusLayer(node: HTMLElement) {
  focus.pushLayer(node);
  return {
    destroy() {
      focus.popLayer(node);
    },
  };
}

/** Releases the focus layer that contains `el` (call when closing an animated overlay). */
export function releaseLayer(el: HTMLElement | null | undefined): void {
  if (el) focus.closeLayer(el);
}
