<script lang="ts">
  // A single photo dropped from a phone (§5.18).
  let { url, title }: { url: string; title?: string } = $props();
</script>

<div class="view">
  <img src={url} alt={title ?? ''} />
  {#if title}<div class="cap">Shared to TV · {title}</div>{/if}
</div>

<style>
  .view {
    position: absolute;
    inset: 0;
    background: #000;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .cap {
    position: absolute;
    left: 5rem;
    bottom: 2.5rem;
    font-size: 1.125rem;
    color: var(--text-2);
    animation: out 1s 4s forwards;
  }
  @keyframes out {
    to {
      opacity: 0;
    }
  }
</style>
