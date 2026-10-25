<script lang="ts">
  import type { ContinueItem } from '@tvos/shared';
  import { focusable } from '@tvos/ui';

  interface Props {
    item: ContinueItem;
    group?: string;
    onfocus?: (item: ContinueItem) => void;
    onselect: (item: ContinueItem) => void;
  }

  let { item, group = 'cw', onfocus, onselect }: Props = $props();
</script>

<article class="card">
  <button class="art" aria-label={item.title} use:focusable={{ group, id: 'cw:' + item.id, onFocus: () => onfocus?.(item), onSelect: () => onselect(item) }} onclick={() => onselect(item)}>
    {#if item.backdrop}<img src={item.backdrop} alt="" loading="lazy" />{/if}
    <div class="bar"><div class="fill" style:width="{Math.round(item.progress * 100)}%"></div></div>
  </button>
  <div class="title">{item.title}</div>
  <div class="meta">{[item.meta, item.rating ? `★ ${item.rating}` : ''].filter(Boolean).join(' · ')}</div>
</article>

<style>
  .card {
    width: 21rem;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
  .art {
    position: relative;
    height: 11.8125rem;
    padding: 0;
    border: 0;
    border-radius: var(--r-3);
    overflow: hidden;
    background: linear-gradient(135deg, #23263a 0%, #121419 100%);
    display: flex;
    align-items: flex-end;
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition:
      outline-color var(--t-fast) var(--ease),
      transform var(--t-med) var(--ease);
  }
  .art:global(.focused) {
    outline-color: var(--accent);
    transform: translateY(-0.25rem);
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .bar {
    position: relative;
    height: 3px;
    width: 100%;
    background: rgba(255, 255, 255, 0.2);
  }
  .fill {
    height: 3px;
    background: var(--accent);
  }
  .title {
    font-size: 1.1875rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    margin-top: -0.25rem;
    font-size: 0.9375rem;
    color: rgba(236, 238, 242, 0.64);
  }
</style>
