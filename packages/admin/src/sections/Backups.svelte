<script lang="ts">
  // Config backups (§7): daily rotation + one per Save; export/import as JSON.
  import { onMount } from 'svelte';
  import { admin, fmtTime } from '../lib/ctx';

  let { onrestored }: { onrestored: () => Promise<void> } = $props();
  const { client, toast } = admin();

  let list = $state<{ id: string; at: number; label: string; files: string[] }[]>([]);
  let fileInput: HTMLInputElement | undefined = $state();

  async function load(): Promise<void> {
    list = (await client.api<{ backups: typeof list }>('/api/backups')).backups;
  }

  async function create(): Promise<void> {
    await client.api('/api/backups', { method: 'POST' });
    toast('Backup created');
    await load();
  }

  async function restore(id: string): Promise<void> {
    if (!confirm('Restore this backup? The current config is backed up first.')) return;
    await client.api(`/api/backups/${encodeURIComponent(id)}/restore`, { method: 'POST' });
    toast('Restored');
    await onrestored();
    await load();
  }

  async function exportConfig(): Promise<void> {
    const data = await client.api('/api/backups/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tvos-config-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function importConfig(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const bundle = JSON.parse(await file.text());
      const r = await client.api<{ imported: string[] }>('/api/backups/import', { method: 'POST', json: bundle });
      toast(`Imported ${r.imported.join(', ')}`);
      await onrestored();
      await load();
    } catch (err) {
      toast((err as Error).message, 'err');
    } finally {
      if (fileInput) fileInput.value = '';
    }
  }

  onMount(load);
</script>

<div class="section">
  <div class="panel-head">
    <h1>Backups</h1>
    <div class="row">
      <button class="abtn" onclick={create}>Back up now</button>
      <button class="abtn" onclick={exportConfig}>Export…</button>
      <input bind:this={fileInput} type="file" accept="application/json" hidden onchange={importConfig} />
      <button class="abtn" onclick={() => fileInput?.click()}>Import…</button>
    </div>
  </div>
  <p class="hint">Daily copies (14 kept) plus one on every Save here. Secrets are not part of backups or exports.</p>

  <div class="panel">
    <table>
      <thead><tr><th>When</th><th>Kind</th><th>Files</th><th></th></tr></thead>
      <tbody>
        {#each list as b (b.id)}
          <tr>
            <td>{fmtTime(b.at)}</td>
            <td><span class="pill">{b.label}</span></td>
            <td class="muted">{b.files.join(', ')}</td>
            <td><button class="abtn" onclick={() => restore(b.id)}>Restore</button></td>
          </tr>
        {:else}
          <tr><td colspan="4" class="muted">No backups yet.</td></tr>
        {/each}
      </tbody>
    </table>
  </div>
</div>
