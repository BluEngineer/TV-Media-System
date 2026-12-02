<script lang="ts">
  // Updates on the TV: "Update available" with what's new (Bas's commit messages), the
  // "Updating…" screen while the switch happens, and once afterwards "Updated" or
  // "didn't work". The agent decides when the popup may appear (never over a film or game).
  import { fade } from 'svelte/transition';
  import type { UpdateCommit, UpdateState } from '@tvos/shared';
  import { focusable, focusLayer, type AgentClient } from '@tvos/ui';

  interface Props {
    u: UpdateState;
    client: AgentClient;
  }

  let { u, client }: Props = $props();

  const mode = $derived(u.phase === 'installing' ? 'installing' : u.failed ? 'failed' : u.justUpdated ? 'news' : u.prompt ? 'prompt' : null);
  const commits = $derived<UpdateCommit[]>(mode === 'news' ? (u.justUpdated?.commits ?? []) : (u.available?.commits ?? []));

  function send(t: 'update.install' | 'update.later' | 'update.seen'): void {
    client.send({ t });
  }
</script>

{#if mode === 'installing'}
  <div class="overlay solid" transition:fade={{ duration: 250 }}>
    <div class="installing">
      <div class="eyebrow">Update</div>
      <h2>Updating to version {u.available?.version ?? ''}…</h2>
      <p>The TV restarts in about a minute. If anything goes wrong, it goes back to the version it had.</p>
      <div class="bar"><span></span></div>
    </div>
  </div>
{:else if mode}
  <div class="overlay" transition:fade={{ duration: 200 }} use:focusLayer>
    <div class="card">
      {#if mode === 'prompt'}
        <div class="eyebrow">Update available</div>
        <h2>Version {u.available?.version}</h2>
      {:else if mode === 'news'}
        <div class="eyebrow">Updated</div>
        <h2>Now on version {u.justUpdated?.to}</h2>
      {:else}
        <div class="eyebrow bad">Update didn't work</div>
        <h2>Still on version {u.installed.label}</h2>
        <p class="lead">Version {u.failed?.to} didn't start properly, so the TV went back to the version that worked. It won't try that version again by itself.</p>
        {#if u.failed?.error}<p class="detail">{u.failed.error}</p>{/if}
      {/if}

      {#if mode !== 'failed' && commits.length}
        <div class="label">What's new</div>
        <ul class="news">
          {#each commits as c (c.sha)}
            <li use:focusable={{ group: 'update-news' }}>
              <strong>{c.subject}</strong>
              {#if c.body}<span>{c.body}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}

      {#if mode === 'prompt'}
        <p class="note">The TV restarts once, about a minute.</p>
        <div class="actions">
          <button class="tv-btn primary" use:focusable={{ group: 'update', autofocus: true, onSelect: () => send('update.install') }} onclick={() => send('update.install')}>Update now</button>
          <button class="tv-btn" use:focusable={{ group: 'update', onSelect: () => send('update.later') }} onclick={() => send('update.later')}>Later</button>
        </div>
      {:else}
        <div class="actions">
          <button class="tv-btn primary" use:focusable={{ group: 'update', autofocus: true, onSelect: () => send('update.seen') }} onclick={() => send('update.seen')}>OK</button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: absolute;
    inset: 0;
    background: rgba(5, 6, 8, 0.86);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 40;
  }
  .overlay.solid {
    background: var(--bg, #050608);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 3.5rem;
    background: var(--surface);
    border: 1px solid var(--line);
    width: min(72rem, 86vw);
    max-height: 82vh;
  }
  .eyebrow,
  .label {
    font-size: 0.875rem;
    font-weight: 600;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--text-3);
  }
  .eyebrow.bad {
    color: var(--night-2);
  }
  .label {
    margin-top: 1rem;
  }
  h2 {
    margin: 0;
    font-size: 3rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }
  .lead,
  .note,
  .detail,
  .installing p {
    margin: 0;
    font-size: 1.25rem;
    line-height: 1.5;
    color: var(--text-2);
  }
  .detail {
    color: var(--text-3);
    font-size: 1rem;
  }
  .news {
    list-style: none;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .news li {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.875rem 1rem;
    border-left: 3px solid var(--line);
  }
  .news li:global(.focused) {
    border-left-color: var(--accent);
    background: var(--surface-2, rgba(255, 255, 255, 0.04));
  }
  .news strong {
    font-size: 1.375rem;
    font-weight: 600;
  }
  .news span {
    font-size: 1.125rem;
    line-height: 1.45;
    color: var(--text-3);
    white-space: pre-line;
  }
  .actions {
    display: flex;
    gap: 0.875rem;
    margin-top: 1rem;
  }
  .installing {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    width: min(56rem, 80vw);
  }
  .bar {
    height: 4px;
    background: var(--line);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    width: 30%;
    background: var(--accent);
    animation: slide 1.6s ease-in-out infinite;
  }
  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(340%);
    }
  }
</style>
