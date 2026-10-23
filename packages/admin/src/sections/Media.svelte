<script lang="ts">
  // NAS folders (§5.13). UNC paths work as long as Windows has the share's
  // credentials (Credential Manager or a mapped drive with saved login).
  let { config = $bindable() }: { config: any } = $props();

  function add(kind: 'photoRoots' | 'videoRoots'): void {
    config.media[kind] = [...config.media[kind], { name: kind === 'photoRoots' ? 'Photos' : 'Videos', path: '\\\\nas\\' }];
  }

  function remove(kind: 'photoRoots' | 'videoRoots', i: number): void {
    config.media[kind] = config.media[kind].filter((_: unknown, j: number) => j !== i);
  }
</script>

<div class="section">
  <h1>Media (NAS)</h1>
  <p class="hint">
    Use UNC paths like <span class="mono">\\nas\photo</span>. Store the NAS login once in Windows (Credential Manager → Windows Credentials) for
    the user the agent runs as. In development, sample folders are used when these lists are empty.
  </p>

  {#each [{ key: 'photoRoots', title: 'Photo folders' }, { key: 'videoRoots', title: 'Video folders' }] as group (group.key)}
    {@const k = group.key as 'photoRoots' | 'videoRoots'}
    <div class="panel">
      <div class="panel-head">
        <h2>{group.title}</h2>
        <button class="abtn" onclick={() => add(k)}>Add folder</button>
      </div>
      {#if !config.media[k].length}
        <p class="muted">None yet.</p>
      {:else}
        <table>
          <thead><tr><th>Name</th><th>Path</th><th></th></tr></thead>
          <tbody>
            {#each config.media[k] as r, i (i)}
              <tr>
                <td><input class="w-m" bind:value={r.name} aria-label="Name" /></td>
                <td><input class="w-l mono" bind:value={r.path} aria-label="Path" /></td>
                <td><button class="abtn danger" onclick={() => remove(k, i)}>Remove</button></td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </div>
  {/each}

  <div class="panel">
    <h2>Slideshow</h2>
    <div class="form">
      <label for="m-ss">Seconds per photo</label>
      <input id="m-ss" type="number" min="3" max="120" class="w-s" bind:value={config.media.slideshowSec} />
    </div>
  </div>
</div>
