<script lang="ts">
  // Short boot splash that masks startup (§5.1).
  import type { ConnStatus } from '@tvos/ui';

  let { status }: { status: ConnStatus } = $props();
</script>

<div class="splash">
  <div class="bar"></div>
  <div class="t">{status === 'unpaired' ? 'Not authorised' : 'Starting'}</div>
  <div class="s">{status === 'unpaired' ? 'The shell token was rejected by the agent' : 'Connecting to the agent'}</div>
</div>

<style>
  .splash {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: flex-start;
    padding-left: 7.5rem;
    gap: 1.5rem;
    animation: in 900ms var(--ease) both;
  }
  .bar {
    width: 3.5rem;
    height: 0.25rem;
    background: var(--accent);
  }
  .t {
    font-size: 4rem;
    font-weight: 600;
    letter-spacing: -0.04em;
  }
  .s {
    font-size: 1rem;
    letter-spacing: 0.22em;
    text-transform: uppercase;
    color: var(--text-4);
  }
  @keyframes in {
    from {
      opacity: 0;
      transform: translateY(0.75rem);
    }
  }
</style>
