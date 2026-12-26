<script lang="ts">
  import type { NickGroup, Nick } from '#lib/types.ts';
  import { isRootGroup } from '#lib/nicklistGroup.ts';
  import Search from '@lucide/svelte/icons/search';
  import { pendingBufferSwitch, newPendingSwitch, getBuffer, clearPendingSwitchIfCurrent } from '#lib/stores/models.ts';
  import { chatDisplay } from '#lib/stores/chatPresentation.ts';
  import { sendBufferCommand } from '#lib/stores/connectionManager.ts';
  import { settings } from '#lib/stores/settings.ts';
  import { bufferHasNicklist, makeKeyboardActivatable } from '#lib/utils.ts';
  import { insertNickAtCursor, readComposerInput } from '#lib/composerInput.ts';
  import { DEBUG_NICKLIST } from '#lib/debug.ts';

  let { onClose, forceShow }: { onClose?: () => void; forceShow?: boolean } = $props();
  let searchQuery = $state('');

  // The composer a keyboard-activated nick is inserted into, published by InputBar.
  // Clicking a nick opens a query; only Enter or Space writes here.
  const composer = readComposerInput();

  // The same view the chat and the composer are showing, so the member list
  // cannot describe a different conversation than the one on screen.
  let current = $derived($chatDisplay.buffer);
  let isLive = $derived($chatDisplay.live);

  // Whether settings allow showing the nicklist (bypassed when forceShow is true for mobile overlay)
  let showNicklist = $derived(forceShow ?? $settings.showNicklist);

  // Whether current buffer actually has nick data to display
  let hasNicklist = $derived(bufferHasNicklist(current));

  /** Ask WeeChat for a private conversation with this nick. Only reachable from
   *  a live view: the request is a command, not a navigation. */
  function openQuery(nick: Nick): void {
    if (DEBUG_NICKLIST) console.log('[nicklist] clicked', nick.name);
    // The nick's own buffer supplies the server context: the same nick
    // can be queried on several servers at once.
    const request = newPendingSwitch(nick.name, getBuffer(nick.buffer)?.server || null);
    pendingBufferSwitch.set(request);
    sendBufferCommand(nick.buffer, `/query ${nick.name}`);
    setTimeout(() => clearPendingSwitchIfCurrent(request.requestId), 5000);
  }

  /* Use $derived.by() for explicit dependency tracking — ensures Svelte 5
         tracks all reactive reads (searchQueryLower, $currentBuffer) even when
         accessed inside nested callbacks like .map() and .filter(). */
  let filteredNickGroups = $derived.by(() => {
    const query = searchQuery.toLowerCase();
    const nicklist = current?.nicklist;
    if (!nicklist) return [];
    return (Object.entries(nicklist) as [string, NickGroup][])
      // The root group (nicks with no group) is kept: it renders as bare rows
      // without a section box, above the grouped sections.
      .map(([name, group]): [string, NickGroup] => {
        if (!query) return [name, group];
        // Only the nicks are searched. The list does not show the names of the
        // groups, which are "000|o" for the operators and the like.
        const nicks = group.nicks.filter((nick: Nick) => nick.name.toLowerCase().includes(query));
        return [name, { ...group, nicks }];
      })
      .filter(([, group]) => !query || group.nicks.length > 0)
      // WeeChat's root group is the ungrouped nicks; keep it first so they read
      // as a preamble to the grouped sections.
      .sort((a, b) => (isRootGroup(a[0]) ? -1 : isRootGroup(b[0]) ? 1 : 0));
  });

  // The number next to the title counts everybody, also while a search hides some.
  let nickCount = $derived(
    Object.values(current?.nicklist ?? {}).reduce((sum: number, group: NickGroup) => sum + group.nicks.length, 0),
  );

  function nickSectionClass(groupName: string): string {
    // Root nicks have no header and no section box — they are bare rows.
    return isRootGroup(groupName) ? '' : 'nick-group';
  }

  function getPrefixClass(prefix: string): string {
    switch (prefix) {
      case '~': return 'text-[var(--gb-accent)]';
      case '&': return 'text-[var(--gb-danger)]';
      case '@': return 'text-[var(--gb-success)]';
      case '%': return 'text-[var(--gb-warning)]';
      case '+': return 'text-[var(--gb-text-muted)]';
      default: return 'text-text-muted';
    }
  }

  function getPrefix(prefix: string): string {
    return prefix || '';
  }
  function nickNameClasses(classes: string[]): string {
    // Nick backgrounds are the bar's in WeeChat; only foreground colors and
    // attributes apply to a nick name, so strip background classes (cob-/cwb-/ceb-)
    // that would paint a bg-colored band inside the nicklist panel.
    return classes.filter((c) => !c.startsWith("cob-") && !c.startsWith("cwb-") && !c.startsWith("ceb-")).join(" ");
  }
</script>

{#if showNicklist && hasNicklist}
  <!-- The members belong to the open channel, so beside the messages the list has their
       background and only a line between them. Over the messages, on a phone, it is a panel. -->
  <aside aria-label="Nicklist" class="w-52 sm:w-28 lg:w-30 {onClose ? 'bg-panel' : 'bg-bg'} border-l border-border flex flex-col overflow-hidden font-ui" data-testid="nicklist">
    <div class="nicklist-header h-[var(--spacing-nicklist-header-height,40px)] flex-shrink-0 flex items-center justify-between px-3">
      <span class="nicklist-title flex items-baseline gap-1.5 text-sm font-semibold">
        Nicklist
        {#if isLive}<span class="nicklist-count text-xs font-normal text-text-secondary" data-testid="nicklist-count">{nickCount}</span>{/if}
      </span>
      {#if !isLive}
        <!-- The members are who was in the room when the session died, not who is
             in it now. Saying so is the difference between a cached list and a
             claim about the present. -->
        <span class="nicklist-stale text-[10px] text-text-muted" data-testid="nicklist-stale">cached</span>
      {/if}
      {#if onClose}
        <button
          type="button"
          onclick={onClose}
          data-testid="mobile-nicklist-close"
          aria-label="Close nicklist"
          class="px-1 py-0.5 pointer-coarse:px-3 pointer-coarse:py-2 text-sm text-text-secondary hover:text-text hover:bg-surface-raised rounded transition-colors"
          title="Close nicklist"
        >
          ✕
        </button>
      {/if}
    </div>

    <div class="nicklist-search-area">
      <div class="relative">
        <Search size={14} class="nicklist-search-icon absolute left-2 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
        <!-- Uncontrolled input: oninput reads from DOM and updates $state.
               Avoids Svelte 5 controlled-input re-render conflict with Playwright .fill() -->
        <input
          type="text"
          id="nicklist-search"
          data-testid="nicklist-search"
          aria-label="Search nicks"
          placeholder="Search"
          autocapitalize="off"
          oninput={(e) => { searchQuery = (e.target as HTMLInputElement).value; }}
          class="form-input w-full bg-input-bg border border-border rounded-md text-text focus:outline-none focus:border-accent hover:border-text-muted placeholder-text-muted transition-colors pl-7 pr-2 py-1 pointer-coarse:py-2 text-xs"
        />
      </div>
    </div>

    <div class="flex-1 overflow-y-auto px-1 pb-1.5 space-y-2" data-testid="nicklist-items">
      {#snippet nickBody(nick: Nick)}
        <!-- The prefix has a column of its own, so all names start at the same place. -->
        <span class="nick-prefix w-[11px] flex-shrink-0 text-center text-xs {getPrefixClass(getPrefix(nick.prefix))} mr-[3px]">
          {getPrefix(nick.prefix)}
        </span>
        <span class="nick-name text-base/5 truncate {nickNameClasses(nick.nameClasses)}">
          {nick.name}
        </span>
      {/snippet}
      {#each filteredNickGroups as [groupName, group], gi (gi)}
        <div class={nickSectionClass(groupName)}>
          {#each group.nicks as nick (nick.name)}
            {#if isLive}
              <div
                data-testid="nick-item"
                class="nick-item nick-item-live flex items-center cursor-pointer rounded-md pointer-coarse:min-h-9 hover:bg-surface-raised transition-colors"
                title={nick.name}
                onclick={() => openQuery(nick)}
                role="button"
                tabindex="0"
                onkeydown={makeKeyboardActivatable(() => {
                  if (composer.current) insertNickAtCursor(composer.current, nick.name);
                })}
              >
                {@render nickBody(nick)}
              </div>
            {:else}
              <!-- A row that looks clickable and does nothing is worse than one
                   that does not look clickable. A /query needs a session, and a
                   retained view has none. -->
              <div data-testid="nick-item" class="nick-item nick-item-cached flex items-center pointer-coarse:min-h-9 transition-colors" title={nick.name}>
                {@render nickBody(nick)}
              </div>
            {/if}
          {/each}
        </div>
      {/each}
    </div>
  </aside>
{:else if showNicklist && !hasNicklist && onClose}
  <aside aria-label="Nicklist" class="w-52 sm:w-28 lg:w-30 bg-panel border-l border-border flex flex-col overflow-hidden font-ui" data-testid="nicklist">
    <div class="nicklist-header h-[var(--spacing-nicklist-header-height,40px)] flex-shrink-0 flex items-center justify-between px-3">
      <span class="nicklist-title text-sm font-semibold">Nicklist</span>
      {#if onClose}
        <button
          type="button"
          onclick={onClose}
          data-testid="mobile-nicklist-close"
          aria-label="Close nicklist"
          class="px-1 py-0.5 pointer-coarse:px-3 pointer-coarse:py-2 text-sm text-text-secondary hover:text-text hover:bg-surface-raised rounded"
          title="Close nicklist"
        >
          ✕
        </button>
      {/if}
    </div>
    <div class="flex-1 flex items-center justify-center p-4">
      <p class="text-sm text-text-muted text-center">No nicklist for this buffer</p>
    </div>
  </aside>
{/if}

<style>
  /* Spacing, which themes change through the --spacing-* variables. :where() gives the
     rules no weight, so a plain class in the custom CSS wins over them. */
  :where(.nicklist-search-area) {
    padding: var(--spacing-nick-search-padding, 4px 8px);
  }

  :where(.nick-item) {
    /* The list keeps 4px on each side. With the default padding the prefixes start
       under the edge of the search field, and a long name ends close to the border. */
    padding-block: var(--spacing-nick-item-padding-y, 2px);
    padding-inline: calc(var(--spacing-nick-item-padding-x, 12px) - 8px) calc(var(--spacing-nick-item-padding-x, 12px) - 10px);
  }
</style>
