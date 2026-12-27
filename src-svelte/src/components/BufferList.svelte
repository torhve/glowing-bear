<script lang="ts">
  import type { BufferPresentation } from '#lib/types.ts';
  import { buffers, getEffectiveUnread } from '#lib/stores/models.ts';
  import { sidebarOrder, sidebarRows } from '#lib/stores/bufferProjections.ts';
  import { switchBuffer } from '#lib/stores/connectionManager.ts';
  import { activeRowId, chatDisplay, retainedRows } from '#lib/stores/chatPresentation.ts';
  import { selectRetainedBuffer } from '#lib/stores/retainedChat.ts';
  import { settings, updateSettings } from '#lib/stores/settings.ts';
  import { getBufferIconName, getDisplayName, makeKeyboardActivatable } from '#lib/utils.ts';
  import { get } from 'svelte/store';
  import { tooltipAttachment } from '#lib/utils/bufferTooltip.ts';
  import FolderTree from '@lucide/svelte/icons/folder-tree';
  import Pin from '@lucide/svelte/icons/pin';
  import Hash from '@lucide/svelte/icons/hash';
  import User from '@lucide/svelte/icons/user';
  import Server from '@lucide/svelte/icons/server';
  import Monitor from '@lucide/svelte/icons/monitor';
  import Square from '@lucide/svelte/icons/square';
  import Copy from '@lucide/svelte/icons/copy';
  import Badge from './Badge.svelte';

  let { altKeyPressed = false, onBufferSelect = () => {} } = $props();

  // Rows come pre-filtered and pre-sorted from the projection: membership under
  // onlyUnread is part of what the list *is*, and the projection can suppress a
  // publication the component could not.
  // The sidebar has to describe the conversation the chat is showing. A retained
  // view has no live buffers, so the live projection is empty — and an empty
  // sidebar beside a readable chat reads as if the session itself had gone, not
  // as a connection that dropped.
  const isLive = $derived($chatDisplay.live);
  let sortedBuffers = $derived(isLive ? $sidebarRows : $retainedRows);
  let bufferGroups = $derived(
    $settings.orderbyserver
      ? groupByServer(sortedBuffers)
      : [{ key: 'all', label: 'All', buffers: sortedBuffers }]
  );

  // Long-press context menu state
  let longPressBufferId = $state<string | null>(null);
  let longPressMenuX = $state(0);
  let longPressMenuY = $state(0);
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;

  interface BufferGroup {
    key: string;
    label: string;
    buffers: BufferPresentation[];
  }

  // Pinned buffers come first in the sorted rows whatever their server is, so they
  // get a group of their own. Under its server, one pinned buffer would pull the
  // whole server above the others.
  function groupByServer(bufs: BufferPresentation[]): BufferGroup[] {
    const groups: BufferGroup[] = [];
    for (const buf of bufs) {
      const label = buf.pinned ? 'Pinned' : buf.server || 'General';
      const key = buf.pinned ? 'pinned' : `server:${label}`;
      const group = groups.find((g) => g.key === key);
      if (group) group.buffers.push(buf);
      else groups.push({ key, label, buffers: [buf] });
    }
    return groups;
  }

  // The Pinned group has no label with the server. A buffer there names its server when
  // another server has a buffer of the same name, like #support on two networks.
  function sharesName(buf: BufferPresentation): boolean {
    const name = getDisplayName(buf);
    return sortedBuffers.some((other) => other.server !== buf.server && getDisplayName(other) === name);
  }

  function handleBufferClick(bufferId: string) {
    clearLongPress();
    // A retained row is a frozen conversation: selecting it moves the retained
    // view. `switchBuffer` would fetch history and publish a live selection for a
    // buffer the relay is not currently serving.
    if (!get(chatDisplay).live) selectRetainedBuffer(bufferId);
    else void switchBuffer(bufferId);
    onBufferSelect();
  }

  function toggleServers() {
    updateSettings({ orderbyserver: !$settings.orderbyserver });
  }

  function copyBufferName(name: string) {
    navigator.clipboard.writeText(name).catch(() => {});
    longPressBufferId = null;
  }

  function handleLongPressStart(bufferId: string, event: TouchEvent) {
    const touch = event.touches[0] ?? event.changedTouches?.[0];
    if (!touch) return;
    longPressMenuX = touch.clientX;
    longPressMenuY = touch.clientY;

    longPressTimer = setTimeout(() => {
      longPressBufferId = bufferId;
      longPressTimer = null;
    }, 500);
  }

  function clearLongPress() {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    longPressBufferId = null;
  }

  function handleLongPressEnd() {
    clearLongPress();
  }

  // Text color follows Tailwind nav pattern: active = full brightness,
    // inactive = muted, hover brightens. Notifications still use accent.
    // Plain unread lines only brighten the name, so a busy channel does not
    // look like someone asking for attention.
  function getNotifyClass(buffer: BufferPresentation): string {
    if (buffer.id === $activeRowId) return 'text-text font-semibold';
    if (buffer.notification > 0) return 'text-accent font-bold';
    if (getEffectiveUnread(buffer) > 0) return 'text-text font-medium';
    return 'text-text-secondary font-medium group-hover:text-text';
  }

  // The number in a row's badge. Highlights and private messages come first
  // and are counted alone, so a red badge says how many lines ask for
  // attention. Without any, the badge counts the unread lines.
  function getBadgeCount(buffer: BufferPresentation): number {
    return buffer.notification > 0 ? buffer.notification : getEffectiveUnread(buffer);
  }

  // Return icon color class — follows active/hover state for visual cohesion
    // Active icons use full opacity; inactive icons are slightly muted
  function getIconClass(buffer: BufferPresentation): string {
    if (buffer.id === $activeRowId) return 'text-accent opacity-100';
    return 'text-text-muted opacity-75 group-hover:opacity-100 transition-colors';
  }


  function getQuickKeyIndex(buffer: BufferPresentation): number | null {
    if (!altKeyPressed && (!$settings.showQuickKeys || !$settings.enableQuickKeys)) return null;
    // Quick keys are positions in the sorted buffer list, not positions in the
    // filtered list the sidebar happens to show, so they do not move when
    // onlyUnread hides rows.
    const order = get(sidebarOrder);
    const idx = order.indexOf(buffer.id);
    if (idx === -1 || idx >= 9) return null;
    return idx + 1;
  }

  function getBufferIcon(buffer: BufferPresentation) {
    const iconName = getBufferIconName(buffer);
    if (iconName === 'hash') return Hash;
    if (iconName === 'user') return User;
    if (iconName === 'server') return Server;
    if (iconName === 'monitor') return Monitor;
    return Square;
  }
</script>

<nav aria-label="Buffers" class="w-56 sm:w-48 lg:w-52 bg-panel border-r border-border flex flex-col font-ui" data-testid="buffer-list">
  <div class="buffer-list-header h-[var(--spacing-buffer-list-header-height,40px)] flex-shrink-0 flex items-center justify-between ps-3.5 pe-1.5">
    <span class="buffer-list-title text-sm font-semibold text-text">Buffers</span>
    <!-- The icon is the one Settings uses for the same option, and it stays the same. The
         background says whether the option is on, as it does on the nicklist button. -->
    <button
      onclick={toggleServers}
      class="p-1.5 pointer-coarse:p-3 rounded-md transition-colors hover:text-text hover:bg-surface-raised {$settings.orderbyserver ? 'bg-surface-raised text-text' : 'text-text-muted'}"
      aria-label="Group by server"
      aria-pressed={$settings.orderbyserver}
      title="Group by server"
      data-testid="toggle-server-groups"
    >
      <FolderTree size={16} />
    </button>
  </div>

  <div class="flex-1 overflow-y-auto px-1.5 pb-1.5 space-y-2" data-testid="buffer-list-items">
    {#each bufferGroups as group (group.key)}
      <div class="buffer-group">
        {#if $settings.orderbyserver}
          {#if group.key === 'pinned'}
            <div class="buffer-group-label text-[11px] font-semibold text-text-secondary" aria-label="Pinned" title="Pinned"><Pin size={12} aria-hidden="true" /></div>
          {:else}
            <div class="buffer-group-label text-[11px] font-semibold text-text-secondary truncate">{group.label}</div>
          {/if}
        {/if}
        <div class="buffer-item-list">
          {#each group.buffers as buffer, i (buffer.id)}
            <div
              role="button"
              tabindex="0"
              onclick={() => handleBufferClick(buffer.id)}
              onkeydown={makeKeyboardActivatable(() => handleBufferClick(buffer.id))}
              ontouchstart={(e) => handleLongPressStart(buffer.id, e)}
              ontouchend={handleLongPressEnd}
              ontouchcancel={handleLongPressEnd}
              data-testid="buffer-item"
              aria-current={buffer.id === $activeRowId ? 'true' : undefined}
              {@attach tooltipAttachment(buffer)}
              style="--i: {i}"
              class="buffer-item-enter buffer-item group relative flex items-center gap-1 cursor-pointer rounded-md transition-colors duration-150 touch-manipulation select-none {buffer.id === $activeRowId ? 'bg-accent/15 before:absolute before:start-0 before:inset-y-1.5 before:w-0.75 before:rounded-full before:bg-accent' : 'hover:bg-surface-raised active:bg-accent/10'}"
            >
              {#if getBufferIcon(buffer)}
                {const Icon = $derived(getBufferIcon(buffer))}
                <div class="w-5 flex-shrink-0 inline-flex items-center justify-center">
                  <Icon size={16} class={getIconClass(buffer)} />
                </div>
              {/if}
              <span class="buffer-name align-middle text-sm sm:text-xs {getNotifyClass(buffer)} min-w-0 truncate">
                {getDisplayName(buffer)}
              </span>
              {#if group.key === 'pinned' && buffer.server && sharesName(buffer)}
                <!-- The name comes first. The server gets the rest of the row, at least a few letters of it. -->
                <span class="buffer-server min-w-8 flex-1 truncate text-[11px]/4 text-text-secondary" data-testid="buffer-server">{buffer.server}</span>
              {/if}
              {#if buffer.pinned}
                <!-- The mark only shows on hover or focus where a pointer can do that; on a
                     touch screen it stays, and the hover tooltip names it there too. -->
                <span class="buffer-pin ms-auto flex-shrink-0 text-text-secondary pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-within:opacity-100 transition-opacity" role="img" aria-label="Pinned" data-testid="buffer-pin"><Pin size={12} /></span>
              {/if}
              {#if getEffectiveUnread(buffer) > 0}
                <Badge
                  variant={buffer.notification > 0 ? 'danger' : 'default'}
                  mode="subtle"
                  class="{buffer.pinned ? '' : 'ms-auto'} -my-1 flex-shrink-0 text-[11px] font-semibold"
                  data-testid="unread-badge"
                >
                  {getBadgeCount(buffer)}
                </Badge>
              {/if}
              {#if getQuickKeyIndex(buffer) !== null}
                <Badge
                  mode="bright"
                  class="absolute left-0 top-1/2 -translate-y-1/2 h-4 text-[10px] font-bold shadow-sm px-1"
                  data-testid="quick-key"
                >
                  {getQuickKeyIndex(buffer)}
                </Badge>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/each}
  </div>

  {#if longPressBufferId}
    {const targetBuffer = $derived($buffers[longPressBufferId])}
    <div
      onclick={(e) => { e.stopPropagation(); clearLongPress(); }}
      onkeydown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.stopPropagation(); clearLongPress(); } }}
      role="button"
      tabindex="0"
      aria-label="Dismiss menu"
      class="absolute inset-0 z-50 outline-none focus:bg-black/20"
    >
      <div
        class="absolute bg-surface-raised border border-border rounded-lg shadow-xl py-1 min-w-[140px] z-50"
        style="left: {longPressMenuX}px; top: {longPressMenuY}px;"
      >
        {#if targetBuffer}
          <button
            onclick={(e) => { e.stopPropagation(); copyBufferName(getDisplayName(targetBuffer)); clearLongPress(); }}
            data-testid="context-copy-name"
            class="w-full flex items-center gap-2 px-3 py-2 text-sm text-text hover:bg-accent/10 transition-colors"
          >
            <Copy size={14} /> Copy name
          </button>
        {/if}
      </div>
    </div>
  {/if}
</nav>

<style>
  /* Spacing, which themes change through the --spacing-* variables. :where() gives the
     rules no weight, so a plain class in the custom CSS wins over them. */
  :where(.buffer-item) {
    /* The list keeps 6px on each side, so the row gives them back. */
    padding: var(--spacing-buffer-item-padding-y, 8px) calc(var(--spacing-buffer-item-padding-x, 12px) - 6px);
  }

  :where(.buffer-item-list) {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-buffer-group-gap, 2px);
  }

  :where(.buffer-group-label) {
    padding: var(--spacing-buffer-group-label-padding, 4px 8px);
  }
</style>
