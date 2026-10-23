<script lang="ts">
  // Pairing screen for phones and Advanced Settings: enter the code the TV shows
  // (Settings → Pair a phone), or arrive via the QR link (?pair= / ?guest=).
  interface Props {
    title?: string;
    initialCode?: string;
    guest?: boolean;
    onpaired: (token: string, role: string) => void;
  }

  let { title = 'Pair with your TV', initialCode = '', guest = false, onpaired }: Props = $props();

  let code = $state('');
  let name = $state(guessName());
  let busy = $state(false);
  let error = $state<string | null>(null);

  $effect(() => {
    if (initialCode && !code) {
      code = initialCode;
      if (guest) void submit();
    }
  });

  function guessName(): string {
    const ua = navigator.userAgent;
    const m = /Android [\d.]+; ([^;)]+)/.exec(ua);
    if (m) return m[1].replace(/ Build.*/, '').trim();
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/Windows/.test(ua)) return 'Windows PC';
    if (/Mac OS/.test(ua)) return 'Mac';
    return 'Phone';
  }

  async function submit(e?: Event): Promise<void> {
    e?.preventDefault();
    busy = true;
    error = null;
    try {
      const res = await fetch('/api/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), name: guest ? `Guest · ${name}` : name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Pairing failed');
      onpaired(data.token, data.role);
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<form class="pair" onsubmit={submit}>
  <div class="mark"></div>
  <h1>{guest ? 'Guest remote' : title}</h1>
  {#if guest}
    <p>Connecting as a guest…</p>
  {:else}
    <p>On the TV open <strong>Settings → Pair a phone</strong> and enter the 6-digit code, or scan the QR code shown there.</p>
    <label>
      <span class="label">Code</span>
      <input class="code num" inputmode="numeric" autocomplete="one-time-code" maxlength="6" bind:value={code} placeholder="000000" />
    </label>
    <label>
      <span class="label">Device name</span>
      <input bind:value={name} maxlength="40" />
    </label>
    <button class="btn primary" disabled={busy || code.trim().length < 6}>{busy ? 'Pairing…' : 'Pair'}</button>
  {/if}
  {#if error}<p class="err">{error}</p>{/if}
</form>

<style>
  .pair {
    max-width: 24rem;
    margin: 0 auto;
    padding: 3.5rem 1.5rem 2rem;
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
  }
  .mark {
    width: 2.5rem;
    height: 0.25rem;
    background: var(--accent);
  }
  h1 {
    margin: 0;
    font-size: 1.75rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }
  p {
    margin: 0;
    color: var(--text-3);
    line-height: 1.5;
  }
  strong {
    color: var(--text);
    font-weight: 600;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  input {
    height: 2.875rem;
    padding: 0 0.875rem;
    border-radius: var(--r-2);
    border: 1px solid var(--line-strong);
    background: var(--surface);
  }
  .code {
    font-size: 1.5rem;
    letter-spacing: 0.4em;
    height: 3.5rem;
  }
  .btn {
    height: 2.875rem;
  }
  .err {
    color: var(--danger);
  }
</style>
