<script lang="ts">
  // One card in a Media tab row: wide (videos, streams), poster (films and series) or
  // square (albums, playlists). Title and a line under it; an optional badge on the image.
  import { focusable } from '@tvos/ui';

  interface Props {
    id: string;
    group: string;
    shape: 'wide' | 'poster' | 'square';
    image: string | null;
    title: string;
    subtitle?: string;
    /** Corner label on the image (duration, "Live"). */
    badge?: string;
    badgeLive?: boolean;
    /** Text on a plain tile when there is no image. */
    fallback?: string;
    onfocus?: () => void;
    onselect: () => void;
  }

  let { id, group, shape, image, title, subtitle = '', badge, badgeLive = false, fallback, onfocus, onselect }: Props = $props();
  let broken = $state(false);
</script>

<article class="card {shape}">
  <button class="art" aria-label={title} use:focusable={{ group, id, onFocus: onfocus, onSelect: onselect }} onclick={onselect}>
    {#if image && !broken}
      <img src={image} alt="" loading="lazy" onerror={() => (broken = true)} />
    {:else}
      <span class="fb">{fallback ?? title}</span>
    {/if}
    {#if badge}<span class="badge" class:live={badgeLive}>{badge}</span>{/if}
  </button>
  <div class="title">{title}</div>
  {#if subtitle}<div class="meta">{subtitle}</div>{/if}
</article>

<style>
  .card {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .card.wide {
    width: 21rem;
  }
  .card.poster {
    width: 11.5rem;
  }
  .card.square {
    width: 13rem;
  }
  .art {
    position: relative;
    padding: 0;
    border: 0;
    border-radius: var(--r-3);
    overflow: hidden;
    background: #16181e;
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition:
      outline-color var(--t-fast) var(--ease),
      transform var(--t-fast) var(--ease);
  }
  .wide .art {
    aspect-ratio: 16 / 9;
  }
  .poster .art {
    aspect-ratio: 2 / 3;
  }
  .square .art {
    aspect-ratio: 1;
  }
  .art:global(.focused) {
    outline-color: var(--accent);
    transform: scale(1.03);
  }
  .art img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fb {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: flex-end;
    padding: 0.875rem;
    font-size: 1.0625rem;
    font-weight: 600;
    text-align: left;
    color: var(--text);
    background: linear-gradient(150deg, #262a36, #12141a);
  }
  .badge {
    position: absolute;
    right: 0.5rem;
    bottom: 0.5rem;
    padding: 0.0625rem 0.4375rem;
    border-radius: var(--r-1);
    background: rgba(8, 9, 11, 0.82);
    color: #fff;
    font-size: 0.8125rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .badge.live {
    left: 0.625rem;
    top: 0.625rem;
    right: auto;
    bottom: auto;
    background: #e5484d;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .title {
    font-size: 1.125rem;
    font-weight: 600;
    line-height: 1.25;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .meta {
    margin-top: -0.25rem;
    font-size: 0.9375rem;
    color: var(--text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
