<script lang="ts">
  import { isMacOSTauri, isWindowsTauri, minimizeWindow, toggleMaximizeWindow, closeWindow, watchFullscreen } from '#lib/tauriWindow.ts';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import X from '@lucide/svelte/icons/x';

  let { variant = 'inline' } = $props();

  let windowsTauri = $derived(isWindowsTauri());
  let macosTauri = $derived(isMacOSTauri());

  // macOS hides its window buttons in full screen, so their place is not needed there.
  let fullscreen = $state(false);
  $effect(() => {
    if (!macosTauri) return;
    const stop = watchFullscreen((value) => { fullscreen = value; });
    return () => { void stop.then((off) => off()); };
  });
</script>

<!-- macOS draws its own window buttons over the top left corner of the page. Both layouts
     only keep the place free for them, tauri.conf.json says where they are. -->
{#if variant === 'inline'}
  {#if macosTauri && !fullscreen}
    <div class="window-buttons-place w-16.5 flex-shrink-0"></div>
  {/if}
{:else}
  {#if windowsTauri}
    <div class="tauri-titlebar h-8 bg-surface-raised border-b border-border flex items-center justify-end px-2 space-x-1 flex-shrink-0" data-tauri-drag-region>
      <div data-tauri-drag-region="false">
        <button onclick={() => minimizeWindow()} class="px-2 py-1 text-sm text-text-secondary hover:text-text hover:bg-surface-raised rounded" title="Minimize" data-testid="minimize-button"><Minimize2 size={14} /></button>
      </div>
      <div data-tauri-drag-region="false">
        <button onclick={() => toggleMaximizeWindow()} class="px-2 py-1 text-sm text-text-secondary hover:text-text hover:bg-surface-raised rounded" title="Maximize" data-testid="maximize-button"><Maximize2 size={14} /></button>
      </div>
      <div data-tauri-drag-region="false">
        <button onclick={() => closeWindow()} class="px-2 py-1 text-sm text-text-secondary hover:text-white hover:bg-danger rounded" title="Close" data-testid="close-button"><X size={14} /></button>
      </div>
    </div>
  {/if}
  {#if macosTauri && !fullscreen}
    <!-- It stays at the top when the page scrolls, so nothing gets under the buttons. -->
    <div class="tauri-titlebar h-10 flex-shrink-0">
      <div class="window-buttons-bar fixed inset-x-0 top-0 z-10 h-10 bg-bg" data-tauri-drag-region></div>
    </div>
  {/if}
{/if}

<style>
  /* A field reached with the keyboard ends up below the bar, not under it. The value is
     the height of the bar and the margin that the page has around the form. */
  :global(html:has(.window-buttons-bar)) { scroll-padding-top: 4rem; }
</style>
