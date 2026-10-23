// Press-and-hold repeat for remote buttons, with a short haptic tick.

export function buzz(ms = 8): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported */
  }
}

/** Svelte action: fires on press, repeats while held (D-pad, volume). */
export function repeatPress(node: HTMLElement, opts: { fire: () => void; repeat?: boolean }) {
  let o = opts;
  let delay: ReturnType<typeof setTimeout> | undefined;
  let rate: ReturnType<typeof setInterval> | undefined;

  const stop = () => {
    clearTimeout(delay);
    clearInterval(rate);
    node.classList.remove('down');
  };
  const start = (e: PointerEvent) => {
    e.preventDefault();
    node.setPointerCapture?.(e.pointerId);
    node.classList.add('down');
    buzz();
    o.fire();
    if (o.repeat !== false) {
      delay = setTimeout(() => {
        rate = setInterval(() => o.fire(), 110);
      }, 420);
    }
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      o.fire();
    }
  };

  node.addEventListener('pointerdown', start);
  node.addEventListener('pointerup', stop);
  node.addEventListener('pointercancel', stop);
  node.addEventListener('pointerleave', stop);
  node.addEventListener('keydown', key);
  node.addEventListener('contextmenu', (e) => e.preventDefault());
  return {
    update(next: { fire: () => void; repeat?: boolean }) {
      o = next;
    },
    destroy() {
      stop();
      node.removeEventListener('pointerdown', start);
      node.removeEventListener('pointerup', stop);
      node.removeEventListener('pointercancel', stop);
      node.removeEventListener('pointerleave', stop);
      node.removeEventListener('keydown', key);
    },
  };
}
