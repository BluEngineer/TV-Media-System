<script lang="ts">
  // Features this TV uses. A switched-off feature disappears everywhere (its tile, its rows
  // on the Media tab, its tab, its part of the phone app) and TV OS stops checking it in
  // the background. Saved with the main Save button, like the other settings.
  import { FEATURES, featureOn } from '@tvos/shared';

  let { config = $bindable() }: { config: any } = $props();
</script>

<div class="section">
  <h1>Features</h1>

  <div class="panel">
    <h2>What this TV uses</h2>
    <p class="hint">Switch off what nobody here uses: it disappears from the TV and the phone, and TV OS stops checking it in the background. Switch it on again any time; nothing is deleted.</p>
    <div class="list">
      {#each FEATURES as f (f.id)}
        <label class="item">
          <input
            type="checkbox"
            checked={featureOn(config.features, f.id)}
            onchange={(e) => (config.features = { ...config.features, [f.id]: e.currentTarget.checked })}
          />
          <span class="text">
            <strong>{f.name}</strong>
            <span class="muted">{f.hint}</span>
          </span>
        </label>
      {/each}
    </div>
  </div>
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin-top: 0.75rem;
  }
  .item {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
    padding: 0.625rem 0.25rem;
    border-bottom: 1px solid var(--line);
    cursor: pointer;
  }
  .item:last-child {
    border-bottom: none;
  }
  .item input {
    margin-top: 0.2rem;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
</style>
