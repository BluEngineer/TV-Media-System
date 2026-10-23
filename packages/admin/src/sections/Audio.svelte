<script lang="ts">
  import type { TvState } from '@tvos/shared';
  import { admin } from '../lib/ctx';

  let { config = $bindable(), s }: { config: any; s: TvState } = $props();
  const { client, toast } = admin();

  async function applyMapping(): Promise<void> {
    try {
      await client.api('/api/audio/mapping', { method: 'PUT', json: { speakerset: config.audio.speakersetDeviceId, tv: config.audio.tvDeviceId } });
      toast('Audio devices mapped');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }
</script>

<div class="section">
  <h1>Audio</h1>

  <div class="panel">
    <div class="panel-head">
      <h2>Outputs</h2>
      <span class="pill" class:ok={s.audio.available} class:warn={!s.audio.available}>{s.audio.available ? 'Windows audio OK' : 'helper unavailable'}</span>
    </div>
    <div class="form">
      <label for="au-spk">Speakerset</label>
      <select id="au-spk" class="w-l" bind:value={config.audio.speakersetDeviceId} onchange={applyMapping}>
        <option value={null}>Not set</option>
        {#each s.audio.devices as d (d.id)}<option value={d.id}>{d.name}{d.isDefault ? ' (default)' : ''}</option>{/each}
      </select>
      <label for="au-tv">TV speakers</label>
      <select id="au-tv" class="w-l" bind:value={config.audio.tvDeviceId} onchange={applyMapping}>
        <option value={null}>Not set</option>
        {#each s.audio.devices as d (d.id)}<option value={d.id}>{d.name}{d.isDefault ? ' (default)' : ''}</option>{/each}
      </select>
      <p class="hint">TV speakers = the panel's audio over DP/HDMI. Windows volume stays at 100 for it; loudness is the panel volume (MDC).</p>
      <span class="k">Active</span>
      <span>{s.audio.output === 'tv' ? 'TV speakers' : 'Speakerset'} · speakerset {s.audio.volumes.speakerset} · TV {s.audio.volumes.tv}</span>
      <label for="au-step">Volume step</label>
      <input id="au-step" type="number" min="1" max="10" class="w-s" bind:value={config.audio.step} />
    </div>
  </div>

  <div class="panel">
    <h2>Gaming PC (HDMI 2)</h2>
    <div class="form">
      <label for="au-game">Game audio</label>
      <select id="au-game" class="w-m" bind:value={config.audio.gameAudio}>
        <option value="tv">TV speakers</option>
        <option value="speakerset">Speakerset</option>
      </select>
      <p class="hint">
        Manual switch, remembered. TV speakers: the panel plays HDMI 2 audio itself. Speakerset: the speakerset is wired to the media PC, so the game
        PC's sound needs a route: panel audio-out → a second speakerset input (preferred), or panel audio-out → PC line-in with “Listen to this device”
        (adds latency). Pick and document the route once it's tested (docs/VERIFY.md).
      </p>
    </div>
  </div>
</div>
