<script lang="ts">
  // The question before closing a channel or a server. IRC leaves the one and
  // disconnects from the other, which nobody expects from a plain X. Another plugin
  // may do the same or just close it, so there the question says only that.
  import BaseDialog from '#components/BaseDialog.svelte';
  import X from '@lucide/svelte/icons/x';

  let {
    name = '',
    server = false,
    irc = true,
    onLeave = () => {},
  }: {
    name?: string;
    /** The question is about a server, otherwise about a channel. */
    server?: boolean;
    irc?: boolean;
    onLeave?: () => void;
  } = $props();

  let action = $derived(irc ? (server ? 'Disconnect' : 'Leave') : 'Close');

  // Hold ref to BaseDialog component to access its <dialog> element
  let baseDialogRef = $state<{ dialog: HTMLDialogElement | undefined }>();
  let dialog = $derived(baseDialogRef?.dialog);
  export { dialog };

  // Default focus on Stay: Enter is the safe choice.
  let stayButtonRef = $state<HTMLButtonElement>();
  function handleToggle(event: Event) {
    if ((event as ToggleEvent).newState === 'open') stayButtonRef?.focus();
  }

  function leave() {
    dialog?.hidePopover();
    onLeave();
  }
</script>

<BaseDialog bind:this={baseDialogRef} id="leave-dialog" labelledby="leave-dialog-title" aria-describedby="leave-dialog-text" narrow ontoggle={handleToggle}>
  <div class="flex flex-col max-h-[85vh]">
    <!-- Header -->
    <div class="flex items-center justify-between gap-4 px-6 py-4 border-b border-border">
      <h3 id="leave-dialog-title" class="min-w-0 break-words text-lg font-bold text-text">
        {action}{irc && server ? ' from' : ''} {name}?
      </h3>
      <button
        type="button"
        popovertarget="leave-dialog"
        popovertargetaction="hide"
        class="text-text-secondary hover:text-text p-1 rounded transition-colors"
        aria-label="Close"
        data-testid="leave-dialog-close"
      >
        <X size={18} />
      </button>
    </div>

    <!-- Content area -->
    <p id="leave-dialog-text" class="px-6 py-4 overflow-y-auto flex-1 text-sm text-text-secondary">
      {#if irc}
        {server ? 'You will leave all its channels and chats too.' : 'You will leave the channel, not just close it here.'}
        You can come back with <code class="font-mono text-text">{server ? '/connect' : '/join'}</code>.
      {:else}
        You may {server ? 'disconnect from it' : 'leave the channel'} too, not just close it here.
      {/if}
    </p>

    <!-- Footer actions -->
    <div class="px-6 py-4 border-t border-border flex flex-wrap justify-end gap-2">
      <button
        type="button"
        bind:this={stayButtonRef}
        popovertarget="leave-dialog"
        popovertargetaction="hide"
        class="px-4 py-2 bg-accent-strong hover:bg-accent-strong-hover text-white rounded text-sm font-medium transition-colors"
        data-testid="leave-dialog-stay"
      >
        Stay
      </button>
      <button
        type="button"
        onclick={leave}
        class="px-4 py-2 border border-danger text-text hover:bg-danger/15 rounded text-sm transition-colors"
        data-testid="leave-dialog-leave"
      >
        {action}
      </button>
    </div>
  </div>
</BaseDialog>
