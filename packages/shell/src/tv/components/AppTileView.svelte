<script lang="ts">
  import type { AppTile } from '@tvos/shared';
  import { focusable, Icon } from '@tvos/ui';

  interface Props {
    app: AppTile;
    autofocus?: boolean;
    onfocus: (app: AppTile) => void;
    onselect: (app: AppTile) => void;
  }

  let { app, autofocus = false, onfocus, onselect }: Props = $props();

  const bg = $derived(app.id === 'add' ? 'rgba(255,255,255,0.06)' : `linear-gradient(150deg, ${app.tint[0]} 0%, ${app.tint[1]} 100%)`);
</script>

<div class="wrap" class:unavailable={!app.available}>
  <button
    class="tile"
    style:background={bg}
    style:--glow={app.tint[0] + '70'}
    aria-label={app.name}
    data-menu={app.id === 'add' ? undefined : ''}
    use:focusable={{ group: 'apps', id: 'app:' + app.id, autofocus, onFocus: () => onfocus(app), onSelect: () => onselect(app) }}
    onclick={() => onselect(app)}
  >
    {#if app.art.grid}
      <img src={app.art.grid} alt="" />
    {:else}
      <span class="icon"><Icon name={app.icon} size="100%" stroke={1.6} /></span>
    {/if}
  </button>
  <span class="name">{app.name}{#if app.running}<i class="dot" aria-label="running"></i>{/if}</span>
</div>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.875rem;
    flex-shrink: 0;
  }
  .wrap.unavailable .tile {
    opacity: 0.45;
  }
  .tile {
    position: relative;
    width: 9.375rem;
    height: 9.375rem;
    border-radius: var(--r-4);
    border: 0;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--white);
    overflow: hidden;
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition:
      width var(--t-med) var(--ease),
      height var(--t-med) var(--ease),
      box-shadow var(--t-med) var(--ease),
      outline-color var(--t-fast) var(--ease);
  }
  .tile:global(.focused) {
    width: 14.75rem;
    height: 10.75rem;
    outline-color: var(--accent);
    box-shadow: 0 1.625rem 3.75rem var(--glow);
  }
  .icon {
    width: 2.75rem;
    height: 2.75rem;
    transition:
      width var(--t-med) var(--ease),
      height var(--t-med) var(--ease);
  }
  .tile:global(.focused) .icon {
    width: 3.5rem;
    height: 3.5rem;
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 1.0625rem;
    font-weight: 500;
    color: var(--text-3);
    white-space: nowrap;
    transition: color var(--t-fast) var(--ease);
  }
  .wrap:has(:global(.focused)) .name {
    color: var(--white);
  }
  .dot {
    width: 0.3125rem;
    height: 0.3125rem;
    border-radius: 50%;
    background: var(--accent);
  }
</style>
