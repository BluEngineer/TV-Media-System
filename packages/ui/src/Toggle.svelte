<script lang="ts">
  import { focusable } from './focus';

  interface Props {
    on: boolean;
    label: string;
    color?: string;
    tv?: boolean;
    group?: string;
    disabled?: boolean;
    onclick: () => void;
  }

  let { on, label, color = 'var(--accent)', tv = false, group, disabled = false, onclick }: Props = $props();
</script>

{#if tv}
  <button
    class="toggle"
    class:on
    style:--on={color}
    aria-pressed={on}
    aria-label={label}
    {disabled}
    tabindex="-1"
    use:focusable={{ group, disabled, onSelect: onclick }}
    {onclick}
  >
    <span class="knob"></span>
  </button>
{:else}
  <button class="toggle" class:on style:--on={color} aria-pressed={on} aria-label={label} {disabled} {onclick}>
    <span class="knob"></span>
  </button>
{/if}

<style>
  .toggle {
    position: relative;
    flex-shrink: 0;
    width: 2.75rem;
    height: 1.5rem;
    padding: 0;
    border: 0;
    border-radius: 0.75rem;
    background: rgba(236, 238, 242, 0.25);
    transition: background var(--t-med) var(--ease);
  }
  .toggle.on {
    background: var(--on);
  }
  .knob {
    position: absolute;
    top: 0.1875rem;
    left: 0.1875rem;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 50%;
    background: var(--bg);
    transition: transform var(--t-med) var(--ease);
  }
  .toggle.on .knob {
    transform: translateX(1.25rem);
  }
  .toggle:disabled {
    opacity: 0.4;
  }
</style>
