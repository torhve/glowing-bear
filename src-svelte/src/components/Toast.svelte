<script lang="ts">
  import { toastStore, removeToast } from '#lib/toast.ts';
  import { untrack } from 'svelte';

  import X from '@lucide/svelte/icons/x';
  import CheckCircle from '@lucide/svelte/icons/check-circle';
  import AlertCircle from '@lucide/svelte/icons/alert-circle';
  import AlertTriangle from '@lucide/svelte/icons/alert-triangle';

  let _active: import('#lib/toast.ts').Toast[] = $state([]);
  // Map of toast ID -> toast data for toasts currently playing exit animation
  let _removing: Map<number, import('#lib/toast.ts').Toast> = $state(new Map());

  // Ticking counter to force re-render of toasts with dynamic messageFn (countdown)
  let _tick = $state(0);

  $effect(() => {
    const tickInterval = setInterval(() => {
      _tick++;
    }, 1000);
    const unsub = toastStore.subscribe(value => {
      untrack(() => {
        const prevActive = _active;
        const newIds = new Set(value.map(t => t.id));
        const externallyRemoved = prevActive.filter(t => !newIds.has(t.id));
        let nextRemoving = _removing;
        for (const t of externallyRemoved) {
          if (!nextRemoving.has(t.id)) {
            // eslint-disable-next-line svelte/prefer-svelte-reactivity
            nextRemoving = new Map(nextRemoving);
            nextRemoving.set(t.id, t);
            setTimeout(() => scheduleCleanup(t.id), 200);
          }
        }
        _removing = nextRemoving;
        _active = value;
      });
    });
    return () => {
      clearInterval(tickInterval);
      unsub();
    };
  });

  function scheduleCleanup(id: number) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const next = new Map(_removing);
    next.delete(id);
    _removing = next;
  }

  // Display list: active toasts + toasts in exit animation
  let _displayToasts: import('#lib/toast.ts').Toast[] = $derived.by(() => {
    const activeIds = new Set(_active.map(t => t.id));
    const result = [..._active];
    for (const [id, toast] of _removing) {
      if (!activeIds.has(id)) {
        result.push(toast);
      }
    }
    return result;
  });

  function handleClose(id: number) {
    const toast = _active.find(t => t.id === id) ?? _removing.get(id);
    if (!toast) return;
    if (!_removing.has(id)) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity
      const next = new Map(_removing);
      next.set(id, toast);
      _removing = next;
    }
    setTimeout(() => {
      removeToast(id);
      setTimeout(() => scheduleCleanup(id), 0);
    }, 200);
  }

  function getTypeClass(type: string): string {
    switch (type) {
      case 'success': return 'bg-success text-text';
      case 'error': return 'bg-danger text-text';
      case 'warning': return 'bg-warning text-black';
      default: return 'bg-surface-raised text-text';
    }
  }

</script>

<div class="toast-stack fixed right-4 z-50 flex flex-col gap-2 max-w-sm font-ui" data-testid="toast-container">
  {#each _displayToasts as toast (toast.id)}
    <div
      class={[
        'relative group toast-wrapper',
        { 'toast-removing': _removing.has(toast.id) }
      ]}
    >
      <div
        class="toast-item {getTypeClass(toast.type)} rounded-lg shadow-lg px-4 py-3 flex items-start gap-2 relative z-10"
        data-testid="toast"
      >
        {#if toast.type === 'success'}
          <CheckCircle size={16} class="toast-icon text-text flex-shrink-0 mt-0.5" />
        {:else if toast.type === 'error'}
          <AlertCircle size={16} class="toast-icon text-text flex-shrink-0 mt-0.5" />
        {:else if toast.type === 'warning'}
          <AlertTriangle size={16} class="toast-icon text-black flex-shrink-0 mt-0.5" />
        {/if}
        <div class="flex-1 min-w-0">
          <span class="toast-message text-sm">{toast.message}</span>
          {#if toast.messageFn}
            <!-- _tick creates reactive dependency for second-by-second countdown updates.
                 The {#if} reads the derived so it re-evaluates each tick; an unread $derived would never run. -->
            {const _ = $derived(_tick)}
            {#if _ >= 0}
              <span class="block text-xs opacity-70 mt-0.5">Reconnecting in {toast.messageFn()}...</span>
            {/if}
          {/if}
        </div>
        <button
          type="button"
          onclick={() => handleClose(toast.id)}
          class="text-text-secondary/60 hover:text-text flex-shrink-0 transition-colors"
          data-testid="toast-close"
          aria-label="Dismiss"
        >
          <X size={16} />
        </button>
        {#if toast.buttons && toast.buttons.length > 0}
          <div class="toast-actions flex gap-2 mt-2">
            {#each toast.buttons as btn, i (btn.text + i)}
              <button
                onclick={() => btn.action()}
                class="px-3 py-1 text-xs font-medium rounded bg-accent-strong text-white hover:bg-accent-strong-hover btn-glow"
                data-toast-action
                data-testid={`toast-${btn.text.toLowerCase()}-button`}
              >
                {btn.text}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  {/each}
</div>

<style>
  /* Anchored below the TopBar, not at top-4. At top-4 the stack sat inside the
     TopBar's own band and intercepted clicks on its buttons — and once the
     connection banner appeared, the banner's actions were in the same corner.
     A notification must not block the controls it is telling the user to use. */
  .toast-stack {
    top: calc(env(safe-area-inset-top, 0px) + var(--spacing-topbar-height, 40px) + 1rem);
  }
</style>
