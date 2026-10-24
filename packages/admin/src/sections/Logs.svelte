<script lang="ts">
  // Structured logs per module (§9), live.
  import { onMount } from 'svelte';
  import { admin } from '../lib/ctx';

  const { client } = admin();

  interface Entry {
    seq: number;
    t: number;
    level: 'debug' | 'info' | 'warn' | 'error';
    mod: string;
    msg: string;
    data?: Record<string, unknown>;
  }

  let entries = $state<Entry[]>([]);
  let modules = $state<string[]>([]);
  let level = $state<'debug' | 'info' | 'warn' | 'error'>('info');
  let mod = $state('');
  let paused = $state(false);
  let since = 0;
  let box: HTMLDivElement | undefined = $state();

  async function poll(reset = false): Promise<void> {
    if (reset) {
      since = 0;
      entries = [];
    }
    const q = new URLSearchParams({ since: String(since), level, ...(mod ? { mod } : {}) });
    const r = await client.api<{ entries: Entry[]; modules: string[] }>(`/api/logs?${q}`);
    modules = r.modules;
    if (r.entries.length) {
      since = r.entries[r.entries.length - 1].seq;
      entries = [...entries, ...r.entries].slice(-1500);
      const atBottom = box ? box.scrollHeight - box.scrollTop - box.clientHeight < 40 : true;
      if (atBottom) queueMicrotask(() => box && (box.scrollTop = box.scrollHeight));
    }
  }

  onMount(() => {
    void poll(true);
    const t = setInterval(() => !paused && void poll(), 2000);
    return () => clearInterval(t);
  });
</script>

<div class="section">
  <div class="panel-head">
    <h1>Logs</h1>
    <div class="row">
      <select bind:value={level} onchange={() => poll(true)}>
        <option value="debug">Debug</option>
        <option value="info">Info</option>
        <option value="warn">Warnings</option>
        <option value="error">Errors</option>
      </select>
      <select bind:value={mod} onchange={() => poll(true)}>
        <option value="">All modules</option>
        {#each modules as m (m)}<option value={m}>{m}</option>{/each}
      </select>
      <label class="row"><input type="checkbox" bind:checked={paused} /> Pause</label>
    </div>
  </div>
  <div class="log mono" bind:this={box}>
    {#each entries as e (e.seq)}
      <div class="line {e.level}">
        <span class="t">{new Date(e.t).toLocaleTimeString()}</span>
        <span class="lv">{e.level}</span>
        <span class="m">{e.mod}</span>
        <span class="msg">{e.msg}{#if e.data}<span class="data"> {JSON.stringify(e.data)}</span>{/if}</span>
      </div>
    {/each}
  </div>
  <p class="hint">Debug lines only appear when the agent runs with TVOS_LOG_LEVEL=debug. Files: logs\agent-YYYY-MM-DD.log in the data folder.</p>
</div>

<style>
  .log {
    height: calc(100vh - 12rem);
    overflow: auto;
    background: #0b0c0f;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    padding: 0.5rem 0;
  }
  .line {
    display: grid;
    grid-template-columns: 6rem 3.5rem 7rem 1fr;
    gap: 0.5rem;
    padding: 0.125rem 0.75rem;
    line-height: 1.5;
  }
  .t,
  .m {
    color: var(--text-3);
  }
  .lv {
    text-transform: uppercase;
    font-size: 0.6875rem;
    align-self: center;
    color: var(--text-3);
  }
  .warn .lv,
  .warn .msg {
    color: var(--night-2);
  }
  .error .lv,
  .error .msg {
    color: var(--danger);
  }
  .data {
    color: var(--text-4);
    word-break: break-all;
  }

  @media (max-width: 760px) {
    .log {
      height: calc(100vh - 16rem);
    }
    .line {
      grid-template-columns: 4.5rem 3rem minmax(0, 1fr);
    }
    .msg {
      grid-column: 1 / -1;
      overflow-wrap: anywhere;
    }
  }
</style>
