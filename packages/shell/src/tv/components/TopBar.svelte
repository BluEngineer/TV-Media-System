<script lang="ts">
  import { featureOn, type FeatureId, type TvState } from '@tvos/shared';
  import { focusable, Icon } from '@tvos/ui';

  interface Props {
    s: TvState;
    tab: string;
    ontab: (tab: string) => void;
    onquick: () => void;
  }

  let { s, tab, ontab, onquick }: Props = $props();

  const ALL_TABS: { id: string; name: string; feature?: FeatureId }[] = [
    { id: 'home', name: 'Home' },
    { id: 'decor', name: 'Decor', feature: 'decor' },
    { id: 'gaming', name: 'Gaming', feature: 'gaming' },
    { id: 'media', name: 'Media' },
    { id: 'photos', name: 'Photos' },
  ];
  // Tabs of features switched off in Advanced Settings → Features are left out.
  const TABS = $derived(ALL_TABS.filter((t) => !t.feature || featureOn(s.ui.features, t.feature)));

  let now = $state(new Date());
  $effect(() => {
    const t = setInterval(() => (now = new Date()), 10_000);
    return () => clearInterval(t);
  });

  const clock = $derived(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
  const preset = $derived(s.picture.presets.find((p) => p.id === s.picture.preset)?.name ?? '');
</script>

<header>
  <nav>
    {#each TABS as t (t.id)}
      <button class="tab" class:active={tab === t.id} use:focusable={{ group: 'tabs', id: 'tab:' + t.id, onSelect: () => ontab(t.id) }} onclick={() => ontab(t.id)}>
        {t.name}
      </button>
    {/each}
  </nav>
  <div class="status">
    {#if s.night.active}<span class="night" title="Blue light filter on"><Icon name="moon" size="1rem" stroke={2} /></span>{/if}
    {#if s.sleep.active}<span class="sleep num">Sleep {Math.max(1, Math.round(((s.sleep.endsAt ?? 0) - Date.now()) / 60000))}′</span>{/if}
    <span class="preset">{preset}</span>
    <span class="sep"></span>
    {#if s.system.weather}<span class="num">{s.system.weather.tempC}° {s.system.weather.label}</span>{/if}
    <span class="clock num">{clock}</span>
    <button class="qbtn" aria-label="Quick menu" use:focusable={{ group: 'top', id: 'quick-button', onSelect: onquick }} onclick={onquick}>
      <Icon name="quick" size="1.375rem" stroke={1.8} />
    </button>
  </div>
</header>

<style>
  header {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  nav {
    display: flex;
    gap: 2.75rem;
    align-items: center;
  }
  .tab {
    all: unset;
    cursor: pointer;
    font-size: 1.3125rem;
    font-weight: 500;
    color: rgba(236, 238, 242, 0.62);
    padding-bottom: 0.5rem;
    border-bottom: 2px solid transparent;
    transition: color var(--t-fast) var(--ease);
  }
  .tab.active {
    color: var(--white);
    border-bottom-color: var(--accent);
  }
  .tab:global(.focused) {
    color: var(--white);
    outline: 2px solid var(--accent);
    outline-offset: 0.5rem;
    border-radius: 2px;
  }
  .status {
    display: flex;
    gap: 2rem;
    align-items: center;
    font-size: 1.1875rem;
    font-weight: 500;
    color: var(--text-2);
  }
  .preset {
    font-size: 0.9375rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  .sep {
    width: 1px;
    height: 1.25rem;
    background: rgba(236, 238, 242, 0.25);
  }
  .clock {
    font-size: 1.625rem;
    font-weight: 600;
    color: var(--white);
    letter-spacing: -0.01em;
  }
  .night {
    color: var(--night);
    display: flex;
  }
  .sleep {
    color: var(--night-2);
    font-size: 0.9375rem;
  }
  .qbtn {
    width: 2.875rem;
    height: 2.875rem;
    border-radius: var(--r-3);
    border: 1px solid rgba(236, 238, 242, 0.22);
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--white);
  }
  .qbtn:global(.focused) {
    border-color: var(--accent);
  }
</style>
