<script lang="ts">
  import '../app.css';
  import type { BufferData } from '#lib/types.ts';
  import { fontFamilyCss } from '#lib/fontFamily.ts';
  import { fontSizeCss } from '#lib/fontSize.ts';
  import ConnectionForm from '#components/ConnectionForm.svelte';
  import ConnectionBanner from '#components/ConnectionBanner.svelte';
  import TopBar from '#components/TopBar.svelte';
  import ChatView from '#components/ChatView.svelte';
  import InputBar from '#components/InputBar.svelte';
  import BufferList from '#components/BufferList.svelte';
  import Nicklist from '#components/Nicklist.svelte';
  import Toast from '#components/Toast.svelte';
  import ContentSearchModal from '#components/ContentSearchModal.svelte';
  import { settings, updateSettings } from '#lib/stores/settings.ts';
  import { applyConfiguredTheme, startThemeFollow, themeSlotsKey, themeStore } from '#lib/stores/theme.ts';
  import { syncNativeTheme } from '#lib/nativeTheme.ts';
  import { get } from 'svelte/store';
  import { connected, buffers, currentBuffer, activeBufferId, activeBufferChanged, clearAllUnread, previousBufferId, wconfig, checkAndNavigatePendingNotificationBuffer, historyGateAction } from '#lib/stores/models.ts';
  import { sidebarOrder } from '#lib/stores/bufferProjections.ts';
  import { classifyGlobalCommand, isJumpArm, jumpDigit, quickKeyDigit } from '#lib/keyBindings.ts';
  import { connectionState, setReconnectAttempts, setNextReconnectAt, setErrors } from '#lib/stores/connectionStore.ts';
  import { connect, fetchMoreLines, sendWeeChatCommand, disconnect, requestNicklist, switchBuffer, listScripts, getSession, getWs, initFocusReconnect, cleanupFocusReconnect, setHotlistPollInterval, pendingRetry } from '#lib/stores/connectionManager.ts';
  import { connectionBanner } from '#lib/stores/connectionPresentation.ts';
  import { chatDisplay } from '#lib/stores/chatPresentation.ts';
  import { setHistoryOutcome } from '#lib/stores/historyState.ts';
  import { initNotifications, onDisconnect, refreshIndicators, startIndicatorOwner } from '#lib/notifications.ts';
  import { parseRelayUrl, isPopoverOpen, bufferHasNicklist, captureBufferAppearance, waitForFreshBuffer, scriptInstalled } from '#lib/utils.ts';
  import { controlOwnsKey, isTypingTarget } from '#lib/domFocus.ts';
  import { addToast, toastStore } from '#lib/toast.ts';
  import { showWindow } from '#lib/tauriWindow.ts';
  import { setChatScrollCommands } from '#lib/chatScrollContext.ts';
  import type { ChatScrollCommands, ChatScrollCommandsHolder } from '#lib/chatViewport.ts';
  import { applyComposerEdit, setComposerInput } from '#lib/composerInput.ts';
  import type { ComposerHolder } from '#lib/composerInput.ts';
  import { classifySwipe, isHorizontalDrag, NO_TOUCH, touchOrigin } from '#lib/mobileGestures.ts';
  import type { TouchOrigin } from '#lib/mobileGestures.ts';

  // One holder for this page instance, shared with the composer through context.
  // ChatView fills it while mounted and clears it on unmount. Plain object on
  // purpose: mounting and unmounting the chat view must not re-run page effects.
  const chatScrollCommands: ChatScrollCommandsHolder = { current: null };
  setChatScrollCommands(chatScrollCommands);

  // The composer's textarea, published by InputBar while it is mounted. The page writes
  // to it from the global key handlers, so it no longer looks the element up by its test
  // id. Plain object on purpose, as above: mounting the composer must not re-run effects.
  const composer: ComposerHolder = { current: null };
  setComposerInput(composer);

  /* eslint-disable @typescript-eslint/no-explicit-any -- dev-time debug globals on window */
  if (typeof window !== 'undefined' && import.meta.env.DEV) {
    (window as any).__wconfig = wconfig;
    (window as any).__connected = connected;
    (window as any).__connectionState = connectionState;
    (window as any).__sendWeechatCommand = sendWeeChatCommand;
    (window as any).__setGbSettings = updateSettings;
    (window as any).__setHotlistPollInterval = setHotlistPollInterval;
    (window as any).__setReconnectAttempts = setReconnectAttempts;
    (window as any).__setNextReconnectAt = setNextReconnectAt;
    (window as any).__getSession = getSession;
    (window as any).__getWs = getWs;
    (window as any).__pendingRetry = pendingRetry;
    (window as any).__hideBufferListOnMobile = hideBufferListOnMobile;
    (window as any).__showBufferListOnMobile = showBufferListOnMobile;
    (window as any).__addToast = addToast;
    (window as any).__toastStore = toastStore;
    (window as any).__setConnectionErrors = setErrors;
    $effect(() => {
      (window as any).__wconfig = $wconfig;
      (window as any).__connected = $connected;
      (window as any).__connectionState = $connectionState;
    });
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */



  async function tryAutoConnect() {
    const s = get(settings);
    if (!s.autoconnect || !s.savepassword || !s.hostField || !s.password) {
      return;
    }
    try {
      const { host: parsedHost, port: parsedPort, path: parsedPath } = parseRelayUrl(s.hostField, s.port);
      await connect({
        host: parsedHost,
        port: parsedPort,
        path: parsedPath,
        password: s.password,
        tls: s.tls,
        noCompression: false,
      });
    } catch (e) {
      console.warn('Auto-connect failed:', e);
    }
  }

  // Issue #13: settings holds one palette per OS scheme and the OS picks which one is
  // on screen. This is the only writer of the applied palette, so a slot edit, a
  // settings reset and an OS flip all reach the document through the same code.
  // Declared before the mount effect below, because that effect is what unhides
  // <body> and the palette has to be on the document before the first visible frame.
  $effect(() => {
    void $themeSlotsKey;
    applyConfiguredTheme();
  });

  // The macOS app gives the same look to what the system draws.
  let themeMode = $derived($settings.themeMode);
  $effect(() => {
    void syncNativeTheme(themeMode);
  });

  // A live light/dark flip in the OS re-resolves through that same writer. Owned here
  // so a reconnect or a re-mounted page cannot stack a second listener.
  $effect(() => {
    return startThemeFollow();
  });

  $effect(() => {
    // Initialize notifications, touch gestures, and attempt auto-connect on mount
    void initNotifications();
    initTouchGestures();
    initFocusReconnect();
    void tryAutoConnect();
    checkAndNavigatePendingNotificationBuffer();
    document.body.setAttribute('data-app-ready', 'true');
    void showWindow();

    return () => {
      cleanupTouchGestures();
      cleanupFocusReconnect();
      onDisconnect();
    };
  });

  $effect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if ($connected) {
        e.preventDefault();
        (e as BeforeUnloadEvent).returnValue = '';
      }
    };

    document.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('beforeunload', handleBeforeUnload);
    };
  });

  // One lifecycle-owned owner for the title and the badge. Transports publish
  // state and never touch an indicator, so an unchanged hotlist poll that
  // re-references every background buffer writes neither.
  $effect(() => {
    const stop = startIndicatorOwner();
    return stop;
  });

  $effect(() => {
    // The family is free text like the size, and `lib/fontFamily.ts` decides
    // whether the stored value is something CSS will paint. When it is not —
    // whitespace, a half-typed list, `inherit`, a `var()` — nothing is written
    // at all, so `@theme`'s own `--font-mono` declaration paints. Writing the
    // value verbatim was the defect: a present-but-unpaintable value makes the
    // property `unset` at computed-value time, and the chat inherits the
    // proportional UI font while Settings still shows what was typed.
    const fontFamily = fontFamilyCss($settings.fontfamily);
    if (fontFamily === null) {
      document.documentElement.style.removeProperty('--font-mono');
    } else {
      document.documentElement.style.setProperty('--font-mono', fontFamily);
    }
    // One value, two writers: the custom property the chat rows read and the
    // body size they inherit are the same fact, so they cannot drift apart.
    const fontSize = fontSizeCss($settings.fontsize);
    document.documentElement.style.setProperty('--font-size', fontSize);
    document.body.style.fontSize = fontSize;
  });

  // Appearance is an explicit invalidation: a theme or custom-CSS change can
  // alter the badge palette without changing any count, and a store that
  // compares values cannot see that the picture it produced is now different.
  $effect(() => {
    void $themeStore;
    void $settings.customCSS;
    void $settings.useFavico;
    refreshIndicators();
  });

  $effect(() => {
    const css = $settings.customCSS;
    const oldTag = document.getElementById('custom-css-tag');
    if (oldTag) {
      oldTag.parentNode?.removeChild(oldTag);
    }
    if (css && css.trim()) {
      const newTag = document.createElement('style');
      newTag.id = 'custom-css-tag';
      newTag.type = 'text/css';
      newTag.appendChild(document.createTextNode(css));
      document.head.appendChild(newTag);
    }
  });

  // Control page scrolling: scrollable on the front page, locked whenever the
  // shell is on screen. Keyed on the shell, not on $connected, so a retained
  // view keeps the layout it had — a locked, non-scrolling document with an
  // internally scrolling chat, exactly as when live.
  $effect(() => {
    void $connectionBanner.shellVisible;
    const overflow = $connectionBanner.shellVisible ? 'hidden' : 'auto';
    document.documentElement.style.overflow = overflow;
    document.body.style.overflow = overflow;
  });

  $effect(() => {
    void $activeBufferChanged;
    void $connected;
    if (!$connected) return;
    const buf = $currentBuffer;
    if (!buf) return;
    // `newestWindowFetched` is the freshness question — has THIS session asked the
    // relay for its current newest window? A retained window answers "how many
    // lines am I holding", which is a different question and the wrong one here.
    // When every line in the newest window is hidden, the gate keeps asking for
    // a larger window until visible lines appear, history start is reached or
    // the depth ceiling stops it (see historyGateAction).
    const action = historyGateAction(buf);
    if (action !== 'none') {
      const targetId = buf.id;
      setHistoryOutcome(targetId, 'loading');
      void (async () => {
        try {
          await fetchMoreLines(100, targetId, action === 'deeper');
          // Named rather than swallowed. The chat can tell "still loading" from
          // "this failed" only if somebody records which one happened, and a
          // buffer that renders nothing while offering a retry button forever
          // reads as slow rather than as broken.
          // A completed request is not the same as a complete transcript: the
          // relay may have returned a window and stopped short of the start.
          const settled = get(buffers)[targetId];
          setHistoryOutcome(targetId, settled?.allLinesFetched ? 'loaded' : 'loading');
        } catch (err) {
          console.error('[+page] fetchMoreLines failed:', err);
          setHistoryOutcome(targetId, 'failed');
        }
      })();
    } else if (buf.allLinesFetched) {
      setHistoryOutcome(buf.id, 'loaded');
    }
    // Deltas can create a partial 'root' group before the buffer is first
    // opened (the API streams no initial nicklist state), so the gate is the
    // authoritative-snapshot flag, not group presence.
    if (!buf.nicklistFetched) {
      requestNicklist(buf.id);
    }
  });


  function handleQuickKeys(e: KeyboardEvent) {
    // Skip when focus is in an input field so Alt-combinations like Alt+7 (pipe on Norwegian layout) work for typing
    if (isTypingTarget()) return;

    // Use get() to avoid an $effect dependency on $settings/$sidebarOrder (prevents listener re-registration)
    const s = get(settings);
    if (!s.enableQuickKeys) return;

    const digit = quickKeyDigit(e);
    if (digit === null) return;

    const index = digit === 0 ? 9 : digit - 1;
    e.preventDefault();
    if (!$connected) {
      addToast('Cannot switch buffers — not connected', { type: 'warning', duration: 3000 });
      return;
    }
    // A quick key is a position in the order the sidebar shows. `sidebarOrder` publishes
    // that order without re-sorting on message traffic, and reading it with get() adds no
    // reactive dependency.
    const order = get(sidebarOrder);
    if (index < order.length) {
      const id = order[index];
      if (id) switchBuffer(id);
    }
  }

  // Two-step buffer jump: Alt+J arms the mode, the first digit is the tens place,
  // the second digit switches to that buffer number, any other key aborts.
  let _jumpArmed = $state(false);
  let _jumpTens: number | null = $state(null);
  function handleJumpToBuffer(e: KeyboardEvent) {
    // Skip when focus is in an input field so user can type normally
    if (isTypingTarget()) return;

    // Alt+J -> arm jump mode (tens place reset)
    if (isJumpArm(e)) {
      e.preventDefault();
      _jumpArmed = true;
      _jumpTens = null;
      return;
    }
    if (!_jumpArmed) return;

    // Digits while armed: first is the tens place, the second completes the buffer
    // number. Both halves read the physical key — the reasons are collected once in
    // `#lib/keyBindings.ts`. The old reading of `e.keyCode` reported the character a
    // layout produces, so the key at the QWERTY J position is 'h' on AZERTY and the
    // mode never armed there, and the key labelled 1 is '&' so no digit could be
    // entered. Numpad digits now work where they used to misread: with NumLock off
    // those keys reported keyCode 34-36 and the old check saw page navigation.
    const digit = jumpDigit(e);
    if (digit !== null) {
      e.preventDefault();
      if (_jumpTens === null) {
        _jumpTens = digit;
        return;
      }
      const targetNum = _jumpTens * 10 + digit;
      _jumpArmed = false;
      _jumpTens = null;
      // The jump counts positions in the order the sidebar shows, the same reading
      // the quick keys use.
      const order = get(sidebarOrder);
      const targetIdx = targetNum - 1;
      if (targetIdx >= 0 && targetIdx < order.length) {
        const id = order[targetIdx];
        if (id) switchBuffer(id);
      }
      return;
    }

    // Any other key while armed -> abort
    _jumpArmed = false;
    _jumpTens = null;
  }

  let lastEscapeTime = 0;

  // Alt+A: the most urgent buffer, notifications before unreads, each scanned in
  // buffer-number order from the beginning of the list. Repeated presses advance on
  // their own because switching clears the buffer it lands on.
  function switchToMostUrgentBuffer() {
    const allBuffers = Object.values(get(buffers)) as BufferData[];
    const sortedByNumber = allBuffers
      .filter((b: BufferData) => !b.hidden)
      .sort((a: BufferData, b: BufferData) => a.number - b.number);

    for (const buf of sortedByNumber) {
      if (buf.notification > 0) {
        switchBuffer(buf.id);
        return;
      }
    }
    for (const buf of sortedByNumber) {
      if (buf.unread > 0) {
        switchBuffer(buf.id);
        return;
      }
    }
  }

  // Alt+Arrow: the next or previous visible buffer, by the same order the sidebar
  // shows. If the active buffer is not in that list there is nothing adjacent.
  function switchAdjacentBuffer(dir: -1 | 1) {
    // The same order the sidebar paints and the quick keys count, published without a
    // re-sort on message traffic.
    const order = get(sidebarOrder);
    const curIdx = order.indexOf(get(activeBufferId));
    if (curIdx === -1) return;
    const target = curIdx + dir;
    if (target < 0 || target >= order.length) return;
    const id = order[target];
    if (id) switchBuffer(id);
  }

  function handleGlobalKeyboard(e: KeyboardEvent) {
    // Escape on the chat: one tap blurs the composer, a second within the window disconnects.
    //
    // A dialog owns Escape while one is open, and that key is not a tap on the chat. Measured in
    // Chromium: `dialog[popover]:popover-open` still matches at both the capture and the bubble
    // phase of the keypress that closes a dialog — the dismiss is that keypress's default action,
    // which runs only after every listener has seen the event. So this test sees the dialog the
    // key belongs to, and the key is deliberately left un-prevented: preventing it here would
    // take the dismiss away from the dialog.
    //
    // The gesture this prevents is the ordinary one: Escape closes the dialog, the hand reaches
    // for Escape again, and the second press lands inside the 500 ms window — measured before the
    // rule existed, that pair dropped the session. A key a dialog consumed neither blurs the
    // composer nor arms the double tap, and it ends a half-armed chat sequence: "double Escape"
    // means two keys the chat actually received. The composer is not a dialog, so two Escapes
    // from mid-message still disconnect, which `DisconnectReconnect.test.ts` now pins as well.
    if (e.code === 'Escape') {
      if (isPopoverOpen()) {
        lastEscapeTime = 0;
        return;
      }
      // An open phone overlay takes Escape the same way: the key closes it, and it
      // is no tap on the chat underneath.
      if (isMobileState && (showBufferList || nicklistOpenOnMobile)) {
        hideBufferListOnMobile();
        lastEscapeTime = 0;
        return;
      }

      // Always blur the input so subsequent Alt shortcuts (e.g. Alt+1 quick key) work
      const input = composer.current;
      if (document.activeElement === input) {
        input?.blur();
      }
      const now = Date.now();
      if (now - lastEscapeTime <= 500) {
        // Only disconnect if actually connected — prevents no-op on stale connections
        if (get(connected)) {
          disconnect();
        }
      }
      lastEscapeTime = now;
      return;
    }

    const command = classifyGlobalCommand(e);
    if (command === null) return;

    switch (command) {
      case 'page-up':
      case 'page-down': {
        // Don't scroll chat when user is typing in the input bar
        if (isTypingTarget()) return;
        e.preventDefault();
        // The chat view decides the step and owns the write; a reader who just
        // navigated by wheel or touch keeps the position they chose.
        chatScrollCommands.current?.pageScroll(command === 'page-up' ? -1 : 1);
        return;
      }
      case 'previous-buffer': {
        e.preventDefault();
        const prevId = get(previousBufferId);
        if (prevId) switchBuffer(prevId);
        return;
      }
      case 'focus-composer': {
        e.preventDefault();
        composer.current?.focus();
        return;
      }
      case 'toggle-nicklist': {
        e.preventDefault();
        if (noNicklist) return;
        const s = get(settings);
        updateSettings({ showNicklist: !s.showNicklist });
        return;
      }
      case 'urgent-buffer': {
        e.preventDefault();
        switchToMostUrgentBuffer();
        return;
      }
      case 'buffer-up':
      case 'buffer-down': {
        e.preventDefault();
        switchAdjacentBuffer(command === 'buffer-up' ? -1 : 1);
        return;
      }
      case 'clear-unread': {
        e.preventDefault();
        clearAllUnread();
        sendWeeChatCommand('/input hotlist_clear');
        return;
      }
      case 'buffer-search': {
        e.preventDefault();
        toggleBufferSearchGlobal();
        return;
      }
      case 'content-search': {
        e.preventDefault();
        openContentSearch();
        return;
      }
    }
  }

  function handleGlobalKeyDown(e: KeyboardEvent) {
    handleGlobalKeyboard(e);
    // Use get() to avoid $effect dependency on $settings (prevents listener re-registration)
    const s = get(settings);
    if ((e.code === 'AltLeft' || e.code === 'AltRight') && s.enableQuickKeys && !s.showQuickKeys) {
      updateSettings({ showQuickKeys: true });
    }
  }

  function handleGlobalKeyUp(e: KeyboardEvent) {
    // Use get() to avoid $effect dependency on $settings (prevents listener re-registration)
    const s = get(settings);
    if (e.code === 'AltLeft' || e.code === 'AltRight') {
      if (s.showQuickKeys) {
        updateSettings({ showQuickKeys: false });
      }
    }
  }

  function toggleBufferSearchGlobal() {
    showBufferListOnMobile();
    const modal = document.getElementById('buffer-search-modal');
    modal?.showPopover();
  }

  function openContentSearch() {
    showBufferListOnMobile();
    const modal = document.getElementById('content-search-modal');
    modal?.showPopover();
  }

  // WeeChat's grep result buffer (fullName: 'python.grep', shortName: 'grep').
  const GREP_BUFFER = 'grep';

  async function executeContentSearch(query: string) {
    // Ask before spending three seconds waiting for a buffer that cannot arrive.
    // Falling through would end at `listScripts()`, which also needs the relay, and
    // the search would report "No results found" for a session that is not
    // connected — an explanation that is not merely unhelpful but false.
    if (get(connectionState).status !== 'connected') {
      addToast('Not connected — content search needs the relay', { type: 'info', duration: 4000 });
      return;
    }
    const bufId = get(activeBufferId);
    // The result buffer is reused across searches, so snapshot it first: an
    // existing buffer only counts as a result once it was cleared or changed.
    const before = captureBufferAppearance(GREP_BUFFER);
    sendWeeChatCommand(`/grep ${query}`, bufId);
    // Wait for the buffer to open or change instead of sleeping a fixed second.
    const freshId = await waitForFreshBuffer(GREP_BUFFER, before, 3000);
    if (freshId !== null) {
      await switchBuffer(freshId);
      return;
    }
    // Nothing changed within the wait: either the script is missing or WeeChat
    // rejected the command. Only blame the script when the listing proves it.
    const scripts = await listScripts();
    if (scriptInstalled(scripts, 'grep') === false) {
      addToast('The /grep script is not installed', { type: 'info', duration: 4000 });
    } else {
      addToast('No results found', { type: 'info', duration: 2000 });
    }
  }

  let _altKeyPressed = $state(false);

  function handleAltKeyDown(e: KeyboardEvent) {
    if (e.key === 'Alt' || e.key === 'AltRight' || e.key === 'AltLeft') {
      _altKeyPressed = true;
    }
  }

  function handleAltKeyUp() {
    _altKeyPressed = false;
  }

  function handleTypeToFocus(e: KeyboardEvent) {
    if (typeof window === 'undefined') return;
    if (window.innerWidth < 768) return;
    if (!get(currentBuffer)) return;
    if (e.key.length !== 1) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (isTypingTarget()) return;
    if (isPopoverOpen()) return;
    // Space belongs to the control that has focus. Every other printable key is
    // text for the composer, also right after a click on a button or a row.
    if (e.key === ' ' && controlOwnsKey(e.target instanceof Element ? e.target : null)) return;
    const input = composer.current;
    if (!input) return;
    e.preventDefault();
    applyComposerEdit(input, (value: string, start: number, end: number) => ({
      value: value.substring(0, start) + e.key + value.substring(end),
      cursor: start + 1,
    }));
  }

  // Register keyboard event listeners once on mount — no reactive dependencies to avoid listener tear-down/re-add cycles
  $effect(() => {
    if (typeof window !== 'undefined') {
      document.addEventListener('keydown', handleQuickKeys);
      document.addEventListener('keydown', handleJumpToBuffer);
      document.addEventListener('keydown', handleGlobalKeyDown);
      document.addEventListener('keyup', handleGlobalKeyUp);
      document.addEventListener('keydown', handleAltKeyDown);
      document.addEventListener('keyup', handleAltKeyUp);
      document.addEventListener('keydown', handleTypeToFocus);
    }

    return () => {
      if (typeof window !== 'undefined') {
        document.removeEventListener('keydown', handleQuickKeys);
        document.removeEventListener('keydown', handleJumpToBuffer);
        document.removeEventListener('keydown', handleGlobalKeyDown);
        document.removeEventListener('keyup', handleGlobalKeyUp);
        document.removeEventListener('keydown', handleAltKeyDown);
        document.removeEventListener('keyup', handleAltKeyUp);
        document.removeEventListener('keydown', handleTypeToFocus);
      }
    };
  });

  // The banner's Edit connection reveals the form over a retained chat. This is a
  // presentation mode only: it does not touch transport state, and the retained
  // snapshot survives it, so backing out restores the same view.
  let editingConnection = $state(false);

  // The mode ends on either side of it: a released snapshot means there is no
  // chat to come back to and the form is the whole screen, while a live
  // connection means the edit achieved its purpose and the form has nothing left
  // to do. Without the second half, a successful Connect would leave the form
  // covering the chat it just restored.
  $effect(() => {
    if (!$connectionBanner.shellVisible || $connected) editingConnection = false;
  });

  // Hidden by default on mobile — shown via swipe-right or menu button.
  // Always visible on desktop regardless of this flag.
  let showBufferList = $state(false);
  let nicklistOpenOnMobile = $state(false);
  // Reactive mobile state — updated via resize listener so Svelte re-renders
  // when viewport crosses the 768px threshold. Without this, isMobile() reads
  // stale window.innerWidth that Svelte doesn't track.
  let isMobileState = $state(typeof window !== 'undefined' && window.innerWidth < 768);
  // Whether current buffer has nick data to display (used for auto-hiding nicklist)
  let hasCurrentBufferNicklist = $derived(bufferHasNicklist($chatDisplay.buffer));
  // The list has come and nobody is in it, like in WeeChat's own buffer or in a private
  // chat. Turning it on or off there would change nothing on the screen, only the next
  // channel. On a phone `alwaysnicklist` opens the panel even then.
  let noNicklist = $derived(
    Boolean($chatDisplay.buffer?.nicklistFetched) && !hasCurrentBufferNicklist && !(isMobileState && $settings.alwaysnicklist),
  );
  // Where the current touch started, or nothing until a touchstart lands. `inNicklist`
  // used to be a separate `$state` that only the handlers read, reset at the end of every
  // gesture for no effect — touchstart overwrote it anyway.
  let touchStart: TouchOrigin = NO_TOUCH;

  // Resize listener keeps isMobileState in sync with actual viewport size.
  // This ensures {#if} blocks and touch gesture guards react correctly when
  // the viewport crosses the mobile/desktop boundary.
  $effect(() => {
    function onResize() {
      const prev = isMobileState;
      isMobileState = typeof window !== 'undefined' && window.innerWidth < 768;
      // When transitioning from mobile to desktop, close mobile overlays.
      if (prev && !isMobileState) {
        showBufferList = false;
        nicklistOpenOnMobile = false;
      }
      // When transitioning from desktop to mobile, show buffer list so
      // users can select a buffer. Reset nicklist overlay.
      if (!prev && isMobileState) {
        showBufferList = true;
        nicklistOpenOnMobile = false;
      }
    }
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });

  // Hide buffer list on mobile; also close nicklist overlay since overlays are mutually exclusive.
  function hideBufferListOnMobile() {
    if (isMobileState) { showBufferList = false; nicklistOpenOnMobile = false; }
  }

  // Show buffer list on mobile; close nicklist overlay since overlays are mutually exclusive.
  function showBufferListOnMobile() {
    if (isMobileState) { showBufferList = true; nicklistOpenOnMobile = false; }
  }

  // Tap-the-logo toggle, the gesture the Angular app's clickable brand gave:
  // one control opens and closes the mobile buffer list. Desktop has no hidden
  // buffer list to toggle, so it is a no-op there.
  function toggleBufferListOnMobile() {
    if (!isMobileState) return;
    if (showBufferList) hideBufferListOnMobile();
    else showBufferListOnMobile();
  }

  function isMobile() {
    return isMobileState;
  }

  function initTouchGestures() {
    document.addEventListener('touchstart', handleTouchStart, { passive: true });
    document.addEventListener('touchmove', handleTouchMove, { passive: true });
    document.addEventListener('touchend', handleTouchEnd, { passive: true });
  }

  function cleanupTouchGestures() {
    if (typeof document === 'undefined') return;
    document.removeEventListener('touchstart', handleTouchStart);
    document.removeEventListener('touchmove', handleTouchMove);
    document.removeEventListener('touchend', handleTouchEnd);
  }

  function handleTouchStart(e: TouchEvent) {
    if (!isMobile()) return;
    const firstTouch = e.touches[0];
    if (!firstTouch) return;
    touchStart = touchOrigin(firstTouch, e.target, Date.now());
  }

  function handleTouchMove(e: TouchEvent) {
    if (!isMobile()) return;
    const firstTouch = e.touches[0];
    if (!firstTouch) return;
    if (isHorizontalDrag(touchStart, firstTouch.clientX, firstTouch.clientY)) {
      e.preventDefault();
    }
  }

  function handleTouchEnd(e: TouchEvent) {
    if (!isMobile()) return;
    const firstTouch = e.changedTouches[0];
    if (!firstTouch) return;
    const swipe = classifySwipe(touchStart, firstTouch.clientX, firstTouch.clientY, Date.now(), window.innerWidth);
    if (!swipe) return;

    if (swipe.direction === 'right') {
      // Swipe right -> show buffer list, close nicklist (overlays are mutually exclusive)
      if (touchStart.inNicklist && nicklistOpenOnMobile) {
        // Swipe right on nicklist overlay -> close it and show buffer list
        nicklistOpenOnMobile = false;
        showBufferList = true;
      } else {
        // Swipe right from chat/buffer area -> show buffer list, close nicklist
        showBufferList = true;
        nicklistOpenOnMobile = false;
      }
      return;
    }

    if (swipe.direction === 'left') {
      // Swipe left -> check if from right edge (nicklist) or general (buffer list)
      // If touching the nicklist panel while open -> close it directly
      if (nicklistOpenOnMobile && touchStart.inNicklist) {
        nicklistOpenOnMobile = false;
      }
      // Swipe from right edge -> open nicklist and close buffer list
      else if (swipe.fromRightEdge && !nicklistOpenOnMobile && (hasCurrentBufferNicklist || $settings.alwaysnicklist)) {
        nicklistOpenOnMobile = true;
        showBufferList = false;
      } else if (nicklistOpenOnMobile) {
        // Swipe left on nicklist from non-right-edge -> close it
        nicklistOpenOnMobile = false;
      } else {
        // General swipe left -> close buffer list
        showBufferList = false;
      }
      return;
    }

    // Skip vertical swipe buffer-switching when touch originated inside the chat scroll area.
    // This prevents accidental buffer switches while scrolling through messages on mobile.
    const chatContainer = document.querySelector('[data-testid="chat-messages"]');
    if (chatContainer && touchStart.target && chatContainer.contains(touchStart.target)) {
      return;
    }

    // `sidebarOrder` is the same ordering `sortedVisibleBuffers` produced, but
    // memoized on structure: reading it here used to keep a component-lifetime
    // subscription to a full filter+sort that re-ran on every buffer
    // publication, including message-only traffic that cannot reorder
    // anything. Reading with get() inside a swipe handler adds no dependency.
    const order = get(sidebarOrder);
    const currentBuf = get(currentBuffer);
    const currentIndex = currentBuf ? order.indexOf(currentBuf.id) : -1;
    if (currentIndex === -1) return;

    // A finger moving up walks toward the top of the sidebar, a finger moving down toward
    // the bottom. Out of range reads as nothing, so the first and last rows simply stay put.
    const neighbourId = order[swipe.direction === 'up' ? currentIndex - 1 : currentIndex + 1];
    if (neighbourId) switchBuffer(neighbourId);
  }

</script>

{#if !$connectionBanner.shellVisible || editingConnection}
  <ConnectionForm onBack={editingConnection ? () => { editingConnection = false; } : undefined} />
{:else}
  <div class="main-layout h-dvh flex flex-col bg-bg" data-testid="chat-view">
    <TopBar isMobile={isMobileState} noNicklist={noNicklist} bufferListOpen={showBufferList} onBufferListToggle={toggleBufferListOnMobile} onBufferSelect={hideBufferListOnMobile} onSearchOpen={showBufferListOnMobile} onNicklistToggle={() => { if (isMobile()) { nicklistOpenOnMobile = !nicklistOpenOnMobile; if (nicklistOpenOnMobile) showBufferList = false; } else updateSettings({ showNicklist: !$settings.showNicklist }); }} />
    <div class="main-content relative flex-1 flex overflow-hidden">
      {#if !isMobileState}
        <BufferList altKeyPressed={_altKeyPressed} onBufferSelect={hideBufferListOnMobile} />
      {:else if showBufferList}
        <!-- On a phone the list lies over the chat. Inline it took most of the
             width and left the messages a strip of a few words per line. A tap
             on the dimmed chat closes it, like the logo, a swipe to the left and
             Escape. The dimmed strip sits beside the panel, not under it, so a
             tap anywhere on it reaches the close button. -->
        <div class="mobile-buffer-list-layer absolute inset-0 z-40 flex">
          <div class="mobile-buffer-list-overlay flex w-72 max-w-[85vw] shadow-xl [&>*]:w-full">
            <BufferList altKeyPressed={_altKeyPressed} onBufferSelect={hideBufferListOnMobile} />
          </div>
          <button
            type="button"
            onclick={hideBufferListOnMobile}
            data-testid="buffer-list-close"
            aria-label="Close buffer list"
            class="mobile-buffer-list-backdrop flex-1 bg-black/40"
          ></button>
        </div>
      {/if}
      <!-- The open phone list covers the chat, so the keyboard must not reach it. -->
      <main inert={isMobileState && showBufferList} class="chat-area flex-1 flex flex-col min-w-0">
        <ConnectionBanner onEditConnection={() => { editingConnection = true; }} onLeave={() => { editingConnection = false; disconnect(); }} />
        <ChatView showTopic={isMobileState} onCommands={(commands: ChatScrollCommands | null) => { chatScrollCommands.current = commands; }} />
        <InputBar />
      </main>
      {#if $settings.showNicklist && !isMobileState && hasCurrentBufferNicklist}
        <Nicklist />
      {/if}
      <!-- Desktop nicklist rendered inline -->
      {#if isMobileState && (hasCurrentBufferNicklist || $settings.alwaysnicklist)}
        <div inert={!nicklistOpenOnMobile} class="mobile-nicklist-overlay fixed top-0 right-0 bottom-0 w-52 z-50 transition-transform duration-200 ease-out {nicklistOpenOnMobile ? 'translate-x-0' : 'translate-x-full'}">
          <div class="mobile-nicklist-container h-full bg-panel border-l border-border flex flex-col overflow-hidden [&>*]:w-full">
            <Nicklist forceShow={true} onClose={() => { nicklistOpenOnMobile = false; }} />
          </div>
        </div>
      {/if}
    </div>
  </div>
{/if}

<Toast />

<ContentSearchModal onSearch={executeContentSearch} />
