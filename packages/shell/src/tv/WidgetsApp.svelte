<script lang="ts">
  // The widget window (/tv/?widgets=1): transparent, click-through and never focused,
  // above a Wallpaper Engine wallpaper. It only draws what the launcher sends it.
  import Widgets from './components/Widgets.svelte';
  import { bridge, type WidgetSpec } from './lib/bridge';

  let spec = $state<WidgetSpec | null>(null);
  bridge?.onWidgets?.((next) => (spec = next));
</script>

{#if spec}
  <Widgets {spec} />
{/if}
