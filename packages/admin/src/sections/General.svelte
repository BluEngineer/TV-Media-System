<script lang="ts">
  import type { TvState } from '@tvos/shared';
  import { AccentPicker } from '@tvos/ui';
  import { admin, debounce } from '../lib/ctx';

  let { config = $bindable(), s }: { config: any; s: TvState } = $props();
  const { client } = admin();

  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const liveAccent = debounce((hex: string) => client.send({ t: 'theme.accent', color: hex }), 120);
  const liveDim = debounce((dim: number) => client.send({ t: 'nowplaying.videoLook', dim }), 80);

  function pickAccent(hex: string): void {
    config.accent = hex;
    liveAccent(hex);
  }
</script>

<div class="section">
  <h1>General</h1>

  <div class="panel">
    <h2>TV</h2>
    <div class="form">
      <label for="g-name">Name</label>
      <input id="g-name" class="w-m" bind:value={config.name} />
      <label for="g-loc">Location</label>
      <div class="row">
        <input id="g-loc" class="w-m" bind:value={config.location.name} placeholder="City" />
        <input type="number" step="0.01" class="w-s" bind:value={config.location.lat} aria-label="Latitude" />
        <input type="number" step="0.01" class="w-s" bind:value={config.location.lon} aria-label="Longitude" />
      </div>
      <p class="hint">Latitude/longitude drive sunset times for the blue light filter and the weather in the top bar.</p>
    </div>
  </div>

  <div class="panel">
    <div class="panel-head">
      <h2>Accent colour</h2>
      <span class="hint">Applies live to the TV and every phone</span>
    </div>
    <div class="picker"><AccentPicker value={config.accent} onpick={pickAccent} /></div>
  </div>

  <div class="panel">
    <h2>Power</h2>
    <div class="form">
      <label for="g-tvoff">TV off</label>
      <select id="g-tvoff" class="w-l" bind:value={config.power.tvOffMode}>
        <option value="screen">Screen off: instant on (default)</option>
        <option value="power">Full power off: less energy, about a minute to turn on</option>
      </select>
      <p class="hint">
        Screen off keeps the panel running with a dark screen and muted speakers, so “TV on” is instant. Full power off needs Network Standby on the panel
        (currently {s.panel.info.networkStandby === null ? 'unknown' : s.panel.info.networkStandby ? 'on' : 'off'}).
      </p>
      <span class="k">PC when TV is off</span>
      <div class="row">
        <select bind:value={config.power.pcWhenTvOff}>
          <option value="always">Always on (default)</option>
          <option value="sleep">Sleep</option>
        </select>
        {#if config.power.pcWhenTvOff === 'sleep'}
          <span class="muted">after</span>
          <input type="number" min="0" max="120" class="w-s" bind:value={config.power.sleepDelayMin} />
          <span class="muted">min</span>
        {/if}
      </div>
      <p class="hint">
        The phone remote is served by this PC, so a sleeping PC can't receive “TV on”. Waking needs Wake-on-WLAN (uncertain on this Wi-Fi card) or a
        magic packet from an always-on device such as the NAS. Measured wake time:
        {s.system.measuredWakeSec ? `${s.system.measuredWakeSec} s` : 'not measured yet'}.
      </p>
      <label for="g-wake">Measured wake time (s)</label>
      <input id="g-wake" type="number" min="0" class="w-s" bind:value={config.power.measuredWakeSec} />
      <label for="g-wakeurl">Wake relay URL</label>
      <input id="g-wakeurl" class="w-l mono" bind:value={config.power.wakeUrl} placeholder="http://nas.local:…/wake (sends a magic packet to this PC)" />
      <p class="hint">
        Used by the phone when it can't reach a sleeping PC. This PC's Wi-Fi MAC: <span class="mono">{s.system.wake.mac ?? 'unknown'}</span>. The NAS (or any
        always-on device) needs a small endpoint that sends Wake-on-LAN to that MAC; Wake-on-WLAN support on this card must be checked.
      </p>
      <span class="k">Pause on TV off</span>
      <label class="row"><input type="checkbox" bind:checked={config.power.pauseOnTvOff} /> Pause Spotify and the video player when the TV turns off</label>
      <span class="k">Weekly restart</span>
      <div class="row">
        <input type="checkbox" bind:checked={config.power.weeklyRestart.enabled} aria-label="Weekly restart enabled" />
        <select bind:value={config.power.weeklyRestart.day} disabled={!config.power.weeklyRestart.enabled}>
          {#each DAYS as d, i (d)}<option value={i}>{d}</option>{/each}
        </select>
        <input type="time" bind:value={config.power.weeklyRestart.time} disabled={!config.power.weeklyRestart.enabled} />
      </div>
      <p class="hint">
        Skipped while the TV is on or something plays; phones get a notice 10 minutes ahead; panel power is restored after the reboot.
        {#if s.system.weeklyRestart.nextAt}Next: {new Date(s.system.weeklyRestart.nextAt).toLocaleString()}.{/if}
      </p>
    </div>
  </div>

  <div class="panel">
    <h2>Behaviour</h2>
    <div class="form">
      <span class="k">Now Playing</span>
      <label class="row"><input type="checkbox" bind:checked={config.ui.nowPlayingAutoOpen} /> Open Now Playing when Spotify starts on this TV</label>
      <span class="k">Music video</span>
      <label class="row"><input type="checkbox" bind:checked={config.ui.musicVideoDefault} /> Music video background on (also follows the on/off button on the TV and phone)</label>
      <label for="g-mvdim">Music video dimming</label>
      <div class="row">
        <input
          id="g-mvdim"
          type="range"
          min="0"
          max="90"
          step="5"
          class="w-m"
          bind:value={config.ui.musicVideoDim}
          oninput={() => liveDim(Number(config.ui.musicVideoDim))}
        />
        <span class="num">{config.ui.musicVideoDim} %</span>
      </div>
      <label for="g-mvart">Album cover with video</label>
      <select id="g-mvart" class="w-m" bind:value={config.ui.musicVideoArt} onchange={() => client.send({ t: 'nowplaying.videoLook', art: config.ui.musicVideoArt })}>
        <option value="large">Large (as without video)</option>
        <option value="medium">Medium</option>
        <option value="small">Small (default)</option>
        <option value="hidden">Hidden</option>
      </select>
      <p class="hint">How the video looks behind Now Playing. The TV shows changes right away; Save keeps them.</p>
      <span class="k">Controller hints</span>
      <label class="row"><input type="checkbox" bind:checked={config.ui.controllerHints} /> Show button hints on the TV</label>
      <span class="k">Sleep timer default</span>
      <div class="row"><input type="number" min="5" max="240" class="w-s" bind:value={config.sleepTimer.defaultMinutes} /> <span class="muted">min</span></div>
    </div>
  </div>

  <div class="panel">
    <h2>Controller & pointer</h2>
    <div class="form">
      <span class="k">Guide / PS = Home</span>
      <label class="row"><input type="checkbox" bind:checked={config.controller.globalHome} /> Read the controller natively so Home works over every app</label>
      <span class="k">Sources</span>
      <div class="row">
        <label class="row"><input type="checkbox" bind:checked={config.controller.xinput} /> XInput (Xbox)</label>
        <label class="row"><input type="checkbox" bind:checked={config.controller.hid} /> DualSense / DualShock 4 (HID)</label>
      </div>
      <p class="hint">Turn off Xbox Game Bar (it grabs the Guide button). Steam Input may also claim the PS button while Steam runs.</p>
      <span class="k">Agent navigation</span>
      <label class="row"><input type="checkbox" bind:checked={config.controller.agentNav} /> Drive the launcher from the agent too (only if the in-app gamepad misbehaves)</label>
      <span class="k">Repeat</span>
      <div class="row">
        <input type="number" class="w-s" bind:value={config.controller.repeatDelayMs} aria-label="Repeat delay" /> <span class="muted">ms delay</span>
        <input type="number" class="w-s" bind:value={config.controller.repeatRateMs} aria-label="Repeat rate" /> <span class="muted">ms rate</span>
      </div>
      <span class="k">Trackpad speed</span>
      <div class="row"><input type="number" step="0.1" min="0.2" max="6" class="w-s" bind:value={config.pointer.speed} /></div>
    </div>
  </div>

  <div class="panel">
    <h2>Watchdog</h2>
    <div class="form">
      <span class="k">Hung apps</span>
      <div class="row">
        <label class="row"><input type="checkbox" bind:checked={config.watchdog.restartHungApps} /> Restart the app in front when it stops responding for</label>
        <input type="number" min="15" max="600" class="w-s" bind:value={config.watchdog.hungSeconds} aria-label="Seconds" /> <span class="muted">s</span>
      </div>
      <p class="hint">Always noted in Health & alerts; restarting is optional. Agent and TV shell restarts are handled by the supervisor and the TvosWatchdog service.</p>
    </div>
  </div>
</div>

<style>
  .picker {
    max-width: 34rem;
  }
</style>
