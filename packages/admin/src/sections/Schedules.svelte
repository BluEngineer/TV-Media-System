<script lang="ts">
  // Panel on/off schedules (§5.1 Scheduler). Run by the agent, not the panel's timers.
  let { config = $bindable() }: { config: any } = $props();

  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function add(): void {
    config.schedules = [...config.schedules, { id: Date.now().toString(36), enabled: true, days: [1, 2, 3, 4, 5], on: null, off: '00:30' }];
  }

  function toggleDay(i: number, d: number): void {
    const days: number[] = config.schedules[i].days;
    config.schedules[i].days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort();
  }
</script>

<div class="section">
  <div class="panel-head">
    <h1>Schedules</h1>
    <button class="abtn" onclick={add}>Add schedule</button>
  </div>
  <p class="hint">Turn the TV on or off at set times. Leave a time empty to skip it. Saved with the main Save button.</p>

  <div class="panel">
    {#if !config.schedules.length}
      <p class="muted">No schedules.</p>
    {:else}
      <table>
        <thead><tr><th>On</th><th>Days</th><th>TV on</th><th>TV off</th><th></th></tr></thead>
        <tbody>
          {#each config.schedules as sch, i (sch.id)}
            <tr>
              <td><input type="checkbox" bind:checked={sch.enabled} aria-label="Enabled" /></td>
              <td>
                <div class="days">
                  {#each DAYS as d, di (d)}
                    <button class="day" class:on={sch.days.includes(di)} onclick={() => toggleDay(i, di)}>{d}</button>
                  {/each}
                </div>
              </td>
              <td><input type="time" value={sch.on ?? ''} onchange={(e) => (sch.on = (e.target as HTMLInputElement).value || null)} aria-label="On time" /></td>
              <td><input type="time" value={sch.off ?? ''} onchange={(e) => (sch.off = (e.target as HTMLInputElement).value || null)} aria-label="Off time" /></td>
              <td><button class="abtn danger" onclick={() => (config.schedules = config.schedules.filter((_: unknown, j: number) => j !== i))}>Remove</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</div>

<style>
  .days {
    display: flex;
    gap: 0.25rem;
  }
  .day {
    height: 1.75rem;
    padding: 0 0.5rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-3);
    font-size: 0.75rem;
    font-weight: 600;
  }
  .day.on {
    border-color: var(--accent);
    color: var(--white);
  }
</style>
