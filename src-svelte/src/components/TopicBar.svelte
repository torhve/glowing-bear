<script lang="ts">
  // The name, modes and topic of the open buffer with its pin and close buttons.
  import { get } from 'svelte/store';
  import { activeBufferId, buffers } from '#lib/stores/models.ts';
  import { chatDisplay } from '#lib/stores/chatPresentation.ts';
  import { closeBufferOnWeeChat, pinBuffer, unpinBuffer } from '#lib/stores/connectionManager.ts';
  import type { BufferType } from '#lib/types.ts';
  import { CORE_BUFFER_FULL_NAME } from '#lib/stores/bufferResume.ts';
  import LeaveDialog from '#components/LeaveDialog.svelte';
  import TopicModal from '#components/TopicModal.svelte';
  import LinkifiedText from '#components/LinkifiedText.svelte';
  import FileText from '@lucide/svelte/icons/file-text';
  import Pin from '@lucide/svelte/icons/pin';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import X from '@lucide/svelte/icons/x';

  // The same view the messages show, also after the connection dropped.
  let current = $derived($chatDisplay.buffer);
  let isLive = $derived($chatDisplay.live);
  let name = $derived(current?.shortName || current?.fullName || '');
  let topicText = $derived(current?.title?.map(t => t.text).join('') || '');
  let isIrc = $derived(current?.plugin === 'irc');

  // Modes badge: IRC channel buffers only, and only what WeeChat actually
  // reported. Absent and "" both show nothing — unknown and server-says-none
  // look alike on purpose (legacy relays before WeeChat 4.3 never report).
  let modesBadge = $derived(
    current && isIrc && current.type === 'channel' && current.modes
      ? current.modes
      : '',
  );

  // Toggle pin/unpin for the currently active buffer via WeeChat localvar_set.
  function handleTogglePin() {
    if (!isLive) return;
    const bufId = get(activeBufferId);
    if (!bufId) return;
    const bufferData = get(buffers)[bufId];
    if (!bufferData) return;
    const wasPinned = bufferData.pinned;
    buffers.update(current => {
      const existing = current[bufId];
      if (!existing) return current;
      const updated = { ...current };
      updated[bufId] = { ...existing, pinned: !wasPinned };
      return updated;
    });
    if (wasPinned) {
      unpinBuffer(bufId);
    } else {
      pinBuffer(bufId);
    }
  }

  // What closing does depends on the buffer, so the button says it. Only for IRC is
  // it sure: wee-slack leaves the channel as well, weechat-matrix does not.
  function closeLabel(type: BufferType): string {
    if (type === 'private' || type === 'query') return `Close the chat with ${name}`;
    if (isIrc && type === 'channel') return `Leave ${name}`;
    if (isIrc && type === 'server') return `Disconnect from ${name}`;
    return 'Close buffer';
  }

  // What the question is about. Another buffer can open under the dialog.
  let leaving = $state({ id: '', name: '', server: false, irc: true });
  let leaveDialog = $state<{ dialog: HTMLDialogElement | undefined }>();

  // Close the currently active buffer via WeeChat /close command. That can leave a
  // channel or disconnect from a server, so these two ask first.
  function handleCloseBuffer() {
    if (!isLive || !current) return;
    const { id, type } = current;
    if (type === 'channel' || type === 'server') {
      leaving = { id, name, server: type === 'server', irc: isIrc };
      leaveDialog?.dialog?.showPopover();
      return;
    }
    closeBufferOnWeeChat(id);
  }

  // The buffer can be gone and the connection lost before the answer comes. Then there is
  // nothing left to ask about.
  let canLeave = $derived(isLive && Boolean($buffers[leaving.id]));
  $effect(() => {
    if (!canLeave) leaveDialog?.dialog?.hidePopover();
  });

  function handleLeave() {
    if (canLeave) closeBufferOnWeeChat(leaving.id);
  }
</script>

{#if current}
  <div class="h-[var(--spacing-topicbar-height,32px)] bg-input-bg border-b border-border flex items-center px-3 w-full font-ui" data-testid="topic-bar-container">
    <!-- Left zone: clickable to open topic modal -->
    <button
      type="button"
      data-testid="topic-bar"
      popovertarget="topic-modal"
      class="flex items-center flex-1 min-w-0 text-left text-sm hover:bg-surface transition-colors rounded py-1 pointer-coarse:py-2.5"
      title="Click to view topic"
    >
      <FileText size={14} class="text-text-muted mr-1 flex-shrink-0" />
      <span class="topic-channel-name text-text flex-shrink-0 whitespace-nowrap">{current.shortName}</span>
      {#if modesBadge}
        <span
          class="topic-modes font-mono text-[11px] text-text-secondary ml-2 flex-shrink-0 max-w-40 truncate overflow-hidden whitespace-nowrap"
          data-testid="topic-bar-modes"
          title={modesBadge}
        >{modesBadge}</span>
      {/if}
      <span class="topic-separator text-text-muted mx-2 flex-shrink-0">-</span>
      <span class="topic-text text-text-secondary truncate overflow-hidden min-w-0">
        <LinkifiedText text={topicText} />
      </span>
    </button>

    <!-- Right zone: action controls (always visible) -->
    <div class="flex items-center gap-0.5 flex-shrink-0 ml-2" data-testid="topic-controls">
      <!-- Remote controls are absent, not merely disabled: a retained view has
           no transport to act on, and an inert button invites a click that
           cannot do anything. -->
      {#if isLive}
        <!-- Pin/Unpin button -->
        <button
          type="button"
          onclick={handleTogglePin}
          class="text-text-muted hover:text-text p-1 pointer-coarse:p-2.5 rounded transition-colors"
          data-testid="pin-buffer"
          aria-label={current.pinned ? 'Unpin buffer' : 'Pin buffer'}
          title={current.pinned ? 'Unpin buffer' : 'Pin buffer'}
        >
          {#if current.pinned}
            <PinOff size={16} />
          {:else}
            <Pin size={16} />
          {/if}
        </button>

        <!-- Close button — only show if buffer has no activity (no unread/notification).
             WeeChat does not close its own main buffer, so there is none for it. -->
        {#if current.notification === 0 && current.unread === 0 && current.fullName !== CORE_BUFFER_FULL_NAME}
          <button
            type="button"
            onclick={handleCloseBuffer}
            class="text-text-muted hover:text-danger p-1 pointer-coarse:p-2.5 rounded transition-colors"
            data-testid="close-buffer"
            aria-label={closeLabel(current.type)}
            title={closeLabel(current.type)}
          >
            <X size={16} />
          </button>
        {/if}
      {/if}
    </div>
  </div>
{/if}

<TopicModal
  topic={current?.title || []}
  bufferName={name}
  modes={modesBadge || undefined}
/>

<LeaveDialog bind:this={leaveDialog} name={leaving.name} server={leaving.server} irc={leaving.irc} onLeave={handleLeave} />
