<script lang="ts">
  import { get } from 'svelte/store';
  import { connect, pendingRetry } from '#lib/stores/connectionManager.ts';
  import { connectionState, setConnectionStatus, setErrors, clearErrors } from '#lib/stores/connectionStore.ts';
  import { settings, updateSettings } from '#lib/stores/settings.ts';
  import { addToast } from '#lib/toast.ts';
  import { isTauri, isWindowsTauri } from '#lib/tauriWindow.ts';

  import { isPopoverOpen, parseRelayUrl } from '#lib/utils.ts';
  import { controlOwnsKey } from '#lib/domFocus.ts';
  import { hasNamedConnectionError } from '#lib/utils/connectionFailure.ts';
  import { asset } from '$app/paths';
  import Zap from '@lucide/svelte/icons/zap';
  import Rocket from '@lucide/svelte/icons/rocket';
  import Keyboard from '@lucide/svelte/icons/keyboard';
  import Download from '@lucide/svelte/icons/download';
  import MessageCircle from '@lucide/svelte/icons/message-circle';
  import Globe from '@lucide/svelte/icons/globe';
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import { Kbd, KbdGroup, Sep } from '#components';
  import ErrorBox from '#components/ErrorBox.svelte';
  import Lock from '@lucide/svelte/icons/lock';
  import Key from '@lucide/svelte/icons/key';
  import Monitor from '@lucide/svelte/icons/monitor';
  import Save from '@lucide/svelte/icons/save';
  import Loader2 from '@lucide/svelte/icons/loader-2';
  import type { ProtocolPreference } from '#lib/types.ts';
  import ConnectionArt from './ConnectionArt.svelte';
  import FormInput from './FormInput.svelte';
  import TauriTitlebar from './TauriTitlebar.svelte';
  import { DEBUG_FORM } from '#lib/debug.ts';
  import { version as appVersion } from '../../../package.json';

  // Present only when the form was opened over a retained chat — the banner's
  // Edit connection action. Without it the form is the whole screen and there
  // is nothing to go back to.
  let { onBack }: { onBack?: () => void } = $props();

  // The desktop app, or the web app opened from its own window, is already
  // installed, so the install help would only be noise there.
  function canInstall(): boolean {
    if (isTauri()) return false;
    return typeof window === 'undefined' || !window.matchMedia('(display-mode: standalone)').matches;
  }

  // Populate form fields from saved settings once on mount.
  // Using one-time init (not a reactive $effect) prevents typed values
  // from being overwritten when other form fields trigger updateSettings().
  const savedSettings = get(settings);
  let hostField = $state(savedSettings.hostField || '');
  let port = $state(savedSettings.port || '443');
  let password = $state(savedSettings.password || '');
  let tls = $state(savedSettings.tls || false);
  let hostInvalid = $state(false);
  let showPassword = $state(false);
  let savepassword = $state(savedSettings.savepassword || false);
  let autoconnect = $state(savedSettings.autoconnect || false);
  let shakePassword = $state(false);

  // Autoconnect is handled by +page.svelte's tryAutoConnect(). The ConnectionForm
  // only handles explicit user-initiated connections via handleConnect().
  // This prevents duplicate connection attempts on page load.

  $effect(() => {
    if (!hostField || hostField.trim() === '') {
      hostInvalid = false;
    }
  });

  $effect(() => {
    if ($connectionState.errors.passwordError) {
      shakePassword = true;
      setTimeout(() => { shakePassword = false; }, 500);
    }
  });

  let notificationToastShown = $state(false);

  $effect(() => {
    if ($connectionState.status === 'connected' && !notificationToastShown && $settings.notificationPermission === 'default') {
      notificationToastShown = true;
      const s = get(settings);
      if (s.notificationPermission === 'default') {
        addToast('Open Settings > Notifications to enable desktop notifications', {
          type: 'info',
          duration: 8000,
        });
      }
    }
  });

  function validateHost(): boolean {
    if (!hostField || hostField.trim() === '') {
      hostInvalid = false;
      return false;
    }
    if (hostField.startsWith('[') && hostField.endsWith(']')) {
      hostInvalid = false;
      return true;
    }
    const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
    const hostnameRegex = /^[a-zA-Z0-9.-]+$/;
    const hasPort = hostField.includes(':');
    const hasPath = hostField.includes('/');
    if (hasPort && hasPath) {
      hostInvalid = false;
      return true;
    }
    if (hasPort && !hasPath) {
      if (!ipv4Regex.test(hostField) && !hostnameRegex.test(hostField.split(':')[0] || '')) {
        hostInvalid = true;
        return false;
      }
    }
    if (!hasPort && !hasPath) {
      if (!ipv4Regex.test(hostField) && !hostnameRegex.test(hostField)) {
        hostInvalid = true;
        return false;
      }
    }
    hostInvalid = false;
    return true;
  }

  async function handleConnect() {
    if (DEBUG_FORM) console.log('handleConnect called, hostField:', hostField, 'hostInvalid:', hostInvalid);
    if (!hostField || hostField.trim() === '') {
      hostInvalid = true;
      if (DEBUG_FORM) console.log('validateHost failed, hostInvalid:', hostInvalid);
      return;
    }
    if (!validateHost()) {
      if (DEBUG_FORM) console.log('validateHost failed, hostInvalid:', hostInvalid);
      return;
    }
    clearErrors();
    setConnectionStatus('connecting');
    try {
      const { host: parsedHost, port: parsedPort, path: parsedPath } = parseRelayUrl(hostField, port);
      await connect({
        host: parsedHost,
        port: parsedPort,
        path: parsedPath,
        password,
        tls,
        noCompression: false,
      });
      updateSettings({
        hostField: parsedHost,
        port: parsedPort.toString(),
        tls,
        savepassword,
        autoconnect,
        ...(savepassword ? { password } : {})
      });
    } catch (e) {
      console.error('Connection failed:', e);
      // A rejected `connect()` is not the same fact as a stopped connection. When
      // the shared retry loop is armed, the app has already decided to try again and
      // has said so: status 'reconnecting', a countdown, a toast with a Retry action.
      // Restyling that as a dead 'error' is not cosmetic — the banner gates its
      // countdown on the status being a looping one, so the countdown disappears
      // while a retry is still ticking — and "check settings and try again" is a
      // false instruction when an attempt is already scheduled.
      if (pendingRetry().active) return;
      // The transport already named a failure it can explain (a clock that
      // disagrees with the relay, a wrong password, a WeeChat that is too old).
      // Stacking a generic "unable to connect" on top of that would show the user
      // two explanations, one of them false.
      if (!hasNamedConnectionError($connectionState.errors)) setErrors({ errorMessage: true });
      setConnectionStatus('error');
      addToast('Connection failed. Check settings and try again.', { type: 'error', duration: 10000 });
    }
  }

  function handleHostChange() {
    updateSettings({ hostField });
  }

  function handlePortChange() {
    updateSettings({ port });
  }

  // What the failure block can offer. `protocolUnansweredError` is only ever set
  // for a pinned preference, but the labels stay total rather than assuming it.
  const pinnedLabel = $derived(
    $settings.protocol === 'api' ? 'the new Relay API'
      : $settings.protocol === 'legacy' ? 'the legacy WebSocket'
      : 'the relay protocol you selected');
  const otherProtocol = $derived<ProtocolPreference>($settings.protocol === 'api' ? 'legacy' : 'api');
  const otherLabel = $derived(otherProtocol === 'api' ? 'the new Relay API' : 'the legacy WebSocket');

  // A pin is a stored setting, so these buttons say exactly what they do: rewrite
  // Settings → Relay protocol, then start a new attempt. They live on the failure
  // screen because that is the only screen a user with a bad pin can reach — the
  // settings modal belongs to the chat shell, and a connection that never
  // produced one has no shell. handleConnect() quiesces both transports before it
  // connects, which also ends a retry loop spending its attempts on a transport
  // that cannot work on this port.
  function switchProtocol(protocol: ProtocolPreference) {
    updateSettings({ protocol });
    void handleConnect();
  }

  function toggleTLS() {
    updateSettings({ tls });
  }

  // Toggle save-password checkbox: when unchecked, clear stored password from settings.
  // When checked, only update the savepassword flag — password is saved on connect.
  function toggleSavePassword() {
    if (!savepassword) {
      updateSettings({ savepassword: true });
    } else {
      updateSettings({ savepassword: false, password: '' });
    }
  }

  // Enter anywhere on the page connects, unless the key belongs to a control.
  // A field has its own Enter handler, and a button, a link or a summary keeps
  // its Enter and Space, so a space can be typed and a checkbox toggled. The
  // listener sits on the window because focus rests on the body after a click
  // on plain text, and a key pressed there never passes through the page div.
  // It skips the cases the Connect button would refuse, a key with a modifier,
  // an IME composition and an open dialog, which owns its own Enter.
  function handlePageKeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if ($connectionState.status === 'connecting' || hostInvalid) return;
    if (isPopoverOpen()) return;
    if (controlOwnsKey(e.target instanceof Element ? e.target : null)) return;
    e.preventDefault();
    void handleConnect();
  }
</script>

<svelte:window onkeydown={handlePageKeydown} />

<main
  class="connection-page min-h-[100vh] min-h-dvh flex flex-col overflow-y-scroll font-ui bg-bg"
>
  <TauriTitlebar variant="standalone" />
  <div class="connection-content flex-1 flex items-start justify-center px-3 py-6">
    <div class="connection-card w-full max-w-lg">
      <div class="connection-branding">
        <ConnectionArt />
        <h1 class="connection-title text-3xl font-bold">Glowing Bear</h1>

        <p class="connection-subtitle text-sm mt-1">WeeChat web frontend</p>
      </div>

      <form
        onsubmit={(e) => { e.preventDefault(); handleConnect(); }}
        class="connection-form p-6 space-y-5"
        aria-labelledby="connect-heading"
      >
        <h2 id="connect-heading" class="connection-heading text-2xl font-bold text-text">Connect to WeeChat</h2>
        <div class="connection-host-row grid grid-cols-[minmax(0,1fr)_5.25rem] items-end gap-2">
          <div class="connection-host-field">
            <label for="host" class="block text-xs text-text-secondary mb-1">WeeChat relay hostname</label>
            <div class="relative">
              <Monitor size={16} class="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary" />
              <FormInput
                id="host"
                data-testid="host-input"
                type="text"
                value={hostField}
                oninput={(e: Event) => { hostField = (e.target as HTMLInputElement).value; validateHost(); handleHostChange(); }}
                onkeydown={(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); handleConnect(); } }}
                onblur={() => validateHost()}
                placeholder="Address"
                extraClass={`pl-9 pr-3 ${hostInvalid ? 'border-danger' : ''}`}
                autocapitalize="off"
              />
            </div>
          </div>
          <div class="connection-port-field">
            <label for="port" class="block text-xs text-text-secondary mb-1">Port</label>
            <FormInput
              id="port"
              data-testid="port-input"
              type="text"
              value={port}
              oninput={(e: Event) => { port = (e.target as HTMLInputElement).value; handlePortChange(); }}
              onkeydown={(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); handleConnect(); } }}
              placeholder="443"
              extraClass="pr-3"
            />
          </div>
        </div>

        <div class="connection-password-field">
          <label for="password" class="block text-xs text-text-secondary mb-1">WeeChat relay password</label>
          <div class="relative">
            <Key size={16} class="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary" />
            <FormInput
              id="password"
              data-testid="password-input"
              type={showPassword ? 'text' : 'password'}
              value={password}
              oninput={(e: Event) => { password = (e.target as HTMLInputElement).value; }}
              onkeydown={(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); handleConnect(); } }}
              placeholder="Password"
              extraClass={`pl-9 pr-10 ${shakePassword ? 'shake' : ''}`}
            />
            <button
              type="button"
              data-testid="toggle-password-visibility"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onclick={() => showPassword = !showPassword}
              class="absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary hover:text-text transition-colors"
            >
              {#if showPassword}
                <EyeOff size={18} />
              {:else}
                <Eye size={18} />
              {/if}
            </button>
          </div>
        </div>

        <div class="connection-tls-row grid grid-cols-[auto_auto_1fr] items-center gap-x-2">
          <input
            id="tls"
            data-testid="tls-checkbox"
            type="checkbox"
            bind:checked={tls}
            onchange={() => { toggleTLS(); }}
            aria-describedby={tls ? undefined : 'tls-note'}
            class="mr-1"
          />
          <Lock size={16} class="text-text-secondary flex-shrink-0" />
          <label for="tls" class="text-sm text-text">Use TLS encryption</label>
          {#if !tls}
            <p id="tls-note" class="col-start-3 mt-1 text-xs text-text-secondary">Without TLS, others on the network may read your messages.</p>
          {/if}
        </div>

        <div class="connection-savepassword-row grid grid-cols-[auto_auto_1fr] items-center gap-x-2">
          <input
            id="savepassword"
            data-testid="savepassword-checkbox"
            type="checkbox"
            bind:checked={savepassword}
            onclick={toggleSavePassword}
            aria-describedby={savepassword ? 'savepassword-note' : undefined}
            class="mr-1"
          />
          <Save size={16} class="text-text-secondary flex-shrink-0" />
          <label for="savepassword" class="text-sm text-text">
            Save password in your browser
          </label>
          {#if savepassword}
            <p id="savepassword-note" class="col-start-3 mt-1 text-xs text-text-secondary">The password is stored unencrypted on this device.</p>
          {/if}
        </div>

        {#if savepassword}
          <div class="connection-autoconnect-row flex items-center gap-2">
            <input
              id="autoconnect"
              data-testid="autoconnect-checkbox"
              type="checkbox"
              bind:checked={autoconnect}
              onchange={() => updateSettings({ autoconnect })}
              class="mr-1"
            />
            <Zap size={16} class="text-text-secondary flex-shrink-0" />
            <label for="autoconnect" class="text-sm text-text">
              Automatically connect
            </label>
          </div>
        {/if}

        {#if $connectionState.errors.clockSkewError}
          <ErrorBox errorType="clock-skew">
            <p class="font-medium">WeeChat rejected the login timestamp — not the password.</p>
            <p class="mt-2">
              So that your password never travels in the clear, Glowing Bear hashes it together with the
              current time, and WeeChat only accepts that when the two machines agree on what time it is:
              within <code class="font-mono">relay.network.time_window</code>, 5 seconds by default. A stamp
              outside that window is indistinguishable from a replayed login, so the relay refuses it — and
              retrying cannot help, because every attempt stamps the same wrong time.
            </p>
            <ul class="mt-2 list-disc pl-5 space-y-1">
              <li>Check the clock on this device and on the machine running WeeChat. A laptop that slept,
                a container, or a VM without time sync is usually the one that drifted.</li>
              <li>If they cannot be brought closer, widen the allowance on the WeeChat side:
                <code class="font-mono">/set relay.network.time_window 60</code> (up to 256 seconds).</li>
              <li>A wider window means a captured login stays usable for longer, so prefer fixing the clock.</li>
            </ul>
          </ErrorBox>
        {/if}
        {#if $connectionState.errors.protocolUnansweredError}
          <ErrorBox errorType="protocol-unanswered">
            <p class="font-medium">Nothing at {hostField}:{port} answered as {pinnedLabel} relay.</p>
            <p class="mt-2">
              Settings → Relay protocol is pinned to <code class="font-mono">{$settings.protocol}</code>, so Glowing Bear
              connected that way without probing this address. Either this port runs the other relay, or nothing is
              listening on it — from here those two look the same, and only the first is fixable from this screen.
            </p>
            <div class="connection-error-actions mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="protocol-recovery-auto"
                onclick={() => switchProtocol('auto')}
                disabled={$connectionState.status === 'connecting'}
                class="rounded border border-border px-2.5 py-1 text-text-secondary hover:text-text hover:bg-surface-raised transition-colors disabled:opacity-40"
              >
                Switch to Auto and reconnect
              </button>
              <button
                type="button"
                data-testid="protocol-recovery-other"
                onclick={() => switchProtocol(otherProtocol)}
                disabled={$connectionState.status === 'connecting'}
                class="rounded border border-border px-2.5 py-1 text-text-secondary hover:text-text hover:bg-surface-raised transition-colors disabled:opacity-40"
              >
                Switch to {otherLabel} and reconnect
              </button>
            </div>
          </ErrorBox>
        {/if}
        {#if $connectionState.errors.serverUnreachable && !$connectionState.errors.protocolUnansweredError}
          <ErrorBox errorType="server-unreachable">
            Unable to reach WeeChat relay at {hostField}:{port} — check that it is running and reachable{#if tls} — a TLS toggle that does not match the relay also shows up as "unreachable"{/if}
          </ErrorBox>
        {/if}
        {#if $connectionState.errors.errorMessage}
          <ErrorBox errorType="connection-error">
            Connection error: The client was unable to connect to the WeeChat relay
          </ErrorBox>
        {/if}
        {#if $connectionState.errors.passwordError}
          <ErrorBox errorType="password-error">
            Error: wrong password or token
          </ErrorBox>
        {/if}
        {#if $connectionState.errors.tlsError}
          <ErrorBox errorType="tls-error">
            Secure connection error: Could not establish TLS connection
          </ErrorBox>
        {/if}
        {#if $connectionState.errors.oldWeechatError}
          <ErrorBox errorType="old-weechat">
            WeeChat version error: WeeChat version must be 3.x or later
          </ErrorBox>
        {/if}
        {#if $connectionState.errors.hashAlgorithmDisagree}
          <ErrorBox errorType="hash-algorithm">
            Hash algorithm mismatch: server requires an auth method this client cannot use. Set relay.network.password_hash_algo to "pbkdf2+sha512", "pbkdf2+sha256", "sha256", "sha512", or "plain". If using Tauri, enable TLS for secure context access.
          </ErrorBox>
        {/if}

        <button
          data-testid="connect-button"
          type="submit"
          disabled={$connectionState.status === 'connecting' || hostInvalid}
          class="w-full px-4 py-2 bg-accent-strong hover:bg-accent-strong-hover disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium rounded transition-colors btn-glow"
        >
          {#if $connectionState.status === 'connecting'}
            <Loader2 size={16} class="inline-block mr-1 animate-spin" />
            Connecting<span class="loading-dots"><span>.</span><span>.</span><span>.</span></span>
          {:else}
            <Zap size={16} class="inline-block mr-1" />
            Connect
          {/if}
        </button>
      </form>
      {#if onBack}
        <button
          type="button"
          data-testid="connection-back-to-chat"
          onclick={() => onBack()}
          class="w-full mt-2 px-4 py-2 rounded border border-border text-text-secondary hover:text-text hover:bg-surface-raised transition-colors"
        >
          Back to chat
        </button>
      {/if}


      <div class="info-accordion-container space-y-2">
        <details
          open
          name="help"
          class="info-accordion bg-panel rounded border border-border"
          data-info-section="about"
        >
          <summary
            class="info-accordion-summary px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised transition-colors"
          >
            <img src={asset('glowing-bear.svg')} class="w-4 h-4" alt="" />About
          </summary>
          <div class="info-accordion-content grid gap-x-8 gap-y-2 md:grid-cols-2 px-4 pb-3 text-sm text-text-secondary">
            <p>Glowing Bear is a free, open-source web frontend for <a href="https://weechat.org" target="_blank" rel="noopener noreferrer" class="text-accent underline hover:no-underline transition-colors">WeeChat</a>. WeeChat runs on your server or computer and stays connected, so you can open the same chats with their history on a computer, a tablet or a phone.</p>
            <p>Glowing Bear connects straight to your WeeChat relay, with no server in between. It can show linked images and videos in the chat, notify you about mentions and change its look with themes or your own CSS.</p>
            <p>This version is the original AngularJS app rewritten in Svelte.</p>
            <p data-testid="app-version">Version {appVersion} · <a href={`https://github.com/torhve/glowing-bear/releases/tag/v${appVersion}`} target="_blank" rel="noopener noreferrer" class="text-accent underline hover:no-underline transition-colors">What's new</a></p>
          </div>
        </details>
        <details name="help" class="info-accordion bg-panel rounded border border-border" data-info-section="getting-started">
          <summary class="info-accordion-summary px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised transition-colors">
            <Rocket size={14} />Getting started
          </summary>
          <div class="info-accordion-content px-4 pb-3 text-sm text-text-secondary space-y-2">
            <p>WeeChat 3.x or newer is required.</p>
            <ol class="list-decimal pl-5 space-y-1">
              <li>Add one encrypted relay. On WeeChat 4.10.1 or newer: <code class="font-mono">/relay add tls.api 9010</code>. On older versions: <code class="font-mono">/relay add tls.weechat 9001</code>, or <code class="font-mono">ssl.weechat</code> before WeeChat 4.0.</li>
              <li>Give it a password: <code class="font-mono">/set relay.network.password &lt;password&gt;</code></li>
              <li>Put the certificate and its key in one file at <code class="font-mono">relay.network.tls_cert_key</code>, or <code class="font-mono">ssl_cert_key</code> before WeeChat 4.0.</li>
              <li>Enter the address, port and password above, turn on TLS encryption and click Connect.</li>
            </ol>
            <p>The <a href="https://github.com/torhve/glowing-bear#getting-started-for-users" target="_blank" rel="noopener noreferrer" class="text-accent underline hover:no-underline transition-colors">README</a> covers reverse proxies and certificates in more detail.</p>
          </div>
        </details>
        {#if isWindowsTauri()}
          <details name="help" class="info-accordion bg-panel rounded border border-border" data-info-section="flags">
            <summary class="info-accordion-summary px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised transition-colors">
              <Globe size={14} />Flag emoji rendering on Windows
            </summary>
            <div class="info-accordion-content px-4 pb-3 text-sm text-text-secondary">
              <p>Windows doesn't include a font that renders country flag emojis by default. To see flag emojis properly, install <a href="https://github.com/Chasmical/flag-emojis-for-windows" target="_blank" rel="noopener noreferrer" class="text-accent underline hover:no-underline transition-colors">Flag Emojis for Windows</a>.</p>
            </div>
          </details>
        {/if}
        <details name="help" class="info-accordion bg-panel rounded border border-border" data-info-section="usage">
          <summary class="info-accordion-summary px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised transition-colors">
            <Keyboard size={14} />Keyboard shortcuts
          </summary>
          <div class="info-accordion-content px-4 pb-3 text-sm text-text-secondary space-y-3">
            <div>
              <p class="font-medium text-text mb-1">Navigation</p>
              <table class="w-full text-xs">
                <tbody>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>0–9</Kbd></KbdGroup></td><td class="py-0.5">Quick switch buffer (0 = buffer 10)</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>J</Kbd></KbdGroup> + 2 digits</td><td class="py-0.5">Jump to buffer by number</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>`</Kbd></KbdGroup></td><td class="py-0.5">Previous buffer</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>A</Kbd></KbdGroup></td><td class="py-0.5">Next buffer with activity</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>↑/↓</Kbd></KbdGroup></td><td class="py-0.5">Adjacent buffer</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><Kbd>Esc</Kbd></td><td class="py-0.5">Blur input / double-tap to disconnect</td></tr>
                </tbody>
              </table>
            </div>
            <div>
              <p class="font-medium text-text mb-1">Panels & Search</p>
              <table class="w-full text-xs">
                <tbody>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>n</Kbd></KbdGroup></td><td class="py-0.5">Toggle nicklist</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>L</Kbd></KbdGroup></td><td class="py-0.5">Focus input bar</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>G</Kbd></KbdGroup> / <KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>G</Kbd></KbdGroup></td><td class="py-0.5">Search buffers</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>F</Kbd></KbdGroup></td><td class="py-0.5">Search buffer content (requires <code>/grep</code> script)</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Alt</Kbd><Sep /><Kbd>h</Kbd></KbdGroup></td><td class="py-0.5">Clear all unread</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap">Hold <Kbd>Alt</Kbd></td><td class="py-0.5">Show quick keys legend</td></tr>
                </tbody>
              </table>
            </div>
            <div>
              <p class="font-medium text-text mb-1">Input bar</p>
              <table class="w-full text-xs">
                <tbody>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><Kbd>Enter</Kbd></td><td class="py-0.5">Send message</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Shift</Kbd><Sep /><Kbd>Enter</Kbd></KbdGroup></td><td class="py-0.5">Newline</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><Kbd>Tab</Kbd></td><td class="py-0.5">Nick completion</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>↑</Kbd><Kbd>↓</Kbd></KbdGroup></td><td class="py-0.5">Message history</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Page Up</Kbd><Kbd>Page Down</Kbd></KbdGroup></td><td class="py-0.5">Scroll chat</td></tr>
                </tbody>
              </table>
            </div>
            <div>
              <p class="font-medium text-text mb-1">Readline bindings</p>
              <table class="w-full text-xs">
                <tbody>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>A</Kbd></KbdGroup> / <KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>E</Kbd></KbdGroup></td><td class="py-0.5">Start/end of line</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>U</Kbd></KbdGroup></td><td class="py-0.5">Delete from start of line to cursor</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>W</Kbd></KbdGroup></td><td class="py-0.5">Delete word before cursor</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>B</Kbd></KbdGroup> / <KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>F</Kbd></KbdGroup></td><td class="py-0.5">Move back/forward one char</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>H</Kbd></KbdGroup></td><td class="py-0.5">Backspace</td></tr>
                </tbody>
              </table>
            </div>
            <div>
              <p class="font-medium text-text mb-1">Text formatting</p>
              <table class="w-full text-xs">
                <tbody>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>B</Kbd></KbdGroup> / <KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>I</Kbd></KbdGroup></td><td class="py-0.5">Bold / Italic</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>_</Kbd></KbdGroup></td><td class="py-0.5">Underline</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>Shift</Kbd><Sep /><Kbd>R</Kbd></KbdGroup></td><td class="py-0.5">Reset formatting</td></tr>
                  <tr><td class="py-0.5 pr-3 whitespace-nowrap"><KbdGroup><Kbd>Ctrl</Kbd><Sep /><Kbd>K</Kbd></KbdGroup></td><td class="py-0.5">Color picker</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </details>
        {#if canInstall()}
          <details name="help" class="info-accordion bg-panel rounded border border-border" data-info-section="install">
            <summary class="info-accordion-summary px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised transition-colors">
              <Download size={14} />Install app
            </summary>
            <div class="info-accordion-content px-4 pb-3 text-sm text-text-secondary space-y-2">
              <p>The desktop app for Windows, Linux and Macs with Apple Silicon is on the <a href="https://github.com/torhve/glowing-bear/releases/latest" target="_blank" rel="noopener noreferrer" class="text-accent underline hover:no-underline transition-colors">releases page</a>.</p>
              <p>On a phone, add this page to the home screen: Chrome menu › Add to Home screen, or Safari Share › Add to Home Screen.</p>
              <p>On a computer you can also install this page as an app: Install in the address bar of Chrome or Edge, or File › Add to Dock in Safari on a Mac.</p>
            </div>
          </details>
        {/if}
        <details name="help" class="info-accordion bg-panel rounded border border-border" data-info-section="get-involved">
          <summary class="info-accordion-summary px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised transition-colors">
            <MessageCircle size={14} />Get involved
          </summary>
          <div class="info-accordion-content px-4 pb-3 text-sm text-text-secondary">
            <p>Glowing Bear is developed on <a href="https://github.com/torhve/glowing-bear" target="_blank" rel="noopener noreferrer" class="text-accent underline hover:no-underline transition-colors">GitHub</a>, where you can report bugs and send changes. Chat with us in <span class="whitespace-nowrap">#glowing-bear</span> on <a href="https://libera.chat" target="_blank" rel="noopener noreferrer" class="text-accent underline hover:no-underline transition-colors">Libera.Chat</a>.</p>
          </div>
        </details>
      </div>
    </div>
  </div>
</main>

<style>
  /* Every selector lies in :where() and has no weight, so custom CSS that uses
     these class names still wins. */

  /* Checkboxes and the scrollbar follow the theme. */
  :where(.connection-page) { color-scheme: dark; }
  :where(:global(:is([data-theme="light"], [data-theme="base16-light"], [data-theme="base16-solarized-light"])) .connection-page) { color-scheme: light; }

  :where(.connection-branding) {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: end;
    min-height: 10.625rem;
    padding: 1.5rem;
    border: 1px solid var(--gb-border);
    border-bottom: 0;
    border-radius: 1.25rem 1.25rem 0 0;
    background: var(--gb-panel);
    color: var(--gb-text);
  }
  :where(.connection-subtitle) { font-size: 0.875rem; }
  :where(.connection-form) {
    border: 1px solid var(--gb-border);
    border-radius: 0 0 1.25rem 1.25rem;
    background: light-dark(color-mix(in oklab, var(--gb-bg) 30%, #fff), var(--gb-panel));
  }
  :where(.connection-form label) { font-size: 0.875rem; }
  :where(.connection-form :global(.form-input)) { min-height: 2.875rem; border-radius: 0.625rem; font-size: 1rem; }
  :where(.connection-form [type="checkbox"]) { width: 1.0625rem; height: 1.0625rem; }
  :where(.connection-form [type="submit"]) { min-height: 3rem; border-radius: 0.625rem; font-size: 1rem; }
  :where(.info-accordion-container) { margin-top: 1.5rem; }

  @media (min-width: 48rem) {
    /* The card, the help headings and About are 47rem high together and lie in
       the middle of the window. The place is fixed, because centering would
       move the form whenever another help panel opens. In a low window the card
       gets lower first, so About still fits. */
    :where(.connection-content) { padding-top: max(1.5rem, (100dvh - 47rem) / 2); }
    :where(.connection-card) { display: grid; grid-template-columns: 46% minmax(0, 1fr); max-width: 64rem; }
    :where(.connection-branding) {
      justify-content: start;
      min-height: min(36rem, 100dvh - 14.25rem);
      padding: min(4vw, 3.125rem);
      text-align: center;
      border-right: 0;
      border-bottom: 1px solid var(--gb-border);
      border-radius: 1.25rem 0 0 1.25rem;
    }
    :where(.connection-title) { font-size: min(5vw, 3.125rem); line-height: 1.15; letter-spacing: -0.03em; }
    :where(.connection-subtitle) { font-size: 1.0625rem; }
    :where(.connection-heading) { font-size: 1.75rem; letter-spacing: -0.02em; }
    :where(.connection-form) {
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: min(5vh, 3rem) min(5vw, 4rem);
      border-left: 0;
      border-radius: 0 1.25rem 1.25rem 0;
    }
    :where(.info-accordion-container, .connection-card > button) { grid-column: 1 / -1; }
  }

  /* On a wide window the help headings share one row and the open panel lies
     under it. A browser without ::details-content keeps the stacked panels. */
  @supports selector(::details-content) {
    @media (min-width: 48rem) {
      :where(.info-accordion-container) { display: grid; grid-template-columns: repeat(5, auto); justify-content: space-between; row-gap: 0.5rem; }
      :where(.info-accordion-container:has(> :nth-child(4):last-child)) { grid-template-columns: repeat(4, auto); }
      :where(.info-accordion) { display: contents; }
      :where(.info-accordion-summary) { grid-row: 1; padding-inline: 0.5rem; border-radius: 0.375rem; }
      :where(.info-accordion)::details-content { grid-area: 2 / 1 / auto / -1; contain: inline-size; border-radius: 0.5rem; }
      /* The closed panels lie in the same cell, so only the open one is painted. It lies
         above them, otherwise they would take the clicks on its links. */
      :where(.info-accordion[open])::details-content { background: var(--gb-panel); z-index: 1; }
      :where(.info-accordion-content) { padding: 0.875rem; }
    }
  }
</style>
