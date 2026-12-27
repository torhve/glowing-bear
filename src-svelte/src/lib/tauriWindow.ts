// Tauri window utilities — lazy-loaded to avoid import errors in browser context

import { createOverlayBadgePNG } from './faviconBadge';

let tauriWindow: typeof import('@tauri-apps/api/window') | null = null;

// Detect whether we are running inside a Tauri webview
function isTauri(): boolean {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
}

// Detect Windows platform via user agent string
function isWindowsPlatform(): boolean {
    return typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent);
}

// Detect macOS platform via user agent string
function isMacOSPlatform(): boolean {
    return typeof navigator !== 'undefined' && /macintosh|mac\sos\sx/i.test(navigator.userAgent);
}

async function ensureTauriWindow(): Promise<typeof import('@tauri-apps/api/window') | null> {
    if (tauriWindow !== null || !isTauri()) return tauriWindow;
    try {
        tauriWindow = await import('@tauri-apps/api/window');
    } catch (e) {
        console.warn('Tauri window API unavailable:', e);
    }
    return tauriWindow;
}

// Check if we are running on Windows inside Tauri
function isWindowsTauri(): boolean {
    return isTauri() && isWindowsPlatform();
}

// Check if we are running on macOS inside Tauri
function isMacOSTauri(): boolean {
    return isTauri() && isMacOSPlatform();
}

// Minimize the current window (no-op outside Tauri)
async function minimizeWindow(): Promise<void> {
    if (!isTauri()) return;
    await ensureTauriWindow();
    if (!tauriWindow) return;
    try {
        const win = tauriWindow.getCurrentWindow();
        await win.minimize();
    } catch (e) {
        console.warn('Failed to minimize window:', e);
    }
}

// Toggle between maximized and restored state (no-op outside Tauri)
async function toggleMaximizeWindow(): Promise<void> {
    if (!isTauri()) return;
    await ensureTauriWindow();
    if (!tauriWindow) return;
    try {
        const win = tauriWindow.getCurrentWindow();
        const isMaximized = await win.isMaximized();
        if (isMaximized) {
            await win.unmaximize();
        } else {
            await win.maximize();
        }
    } catch (e) {
        console.warn('Failed to toggle maximize:', e);
    }
}

// Close the current window (no-op outside Tauri)
async function closeWindow(): Promise<void> {
    if (!isTauri()) return;
    await ensureTauriWindow();
    if (!tauriWindow) return;
    try {
        const win = tauriWindow.getCurrentWindow();
        await win.close();
    } catch (e) {
        console.warn('Failed to close window:', e);
    }
}

// Show the current window (no-op outside Tauri)
// Used to unhide the window after frontend has finished loading
async function showWindow(): Promise<void> {
    if (!isTauri()) return;
    await ensureTauriWindow();
    if (!tauriWindow) return;
    try {
        const win = tauriWindow.getCurrentWindow();
        await win.show();
    } catch (e) {
        console.warn('Failed to show window:', e);
    }
}

// Tell whether the window is in full screen, now and after every resize (no-op outside Tauri).
// Returns the function that stops it.
async function watchFullscreen(onChange: (fullscreen: boolean) => void): Promise<() => void> {
    if (!isTauri()) return () => {};
    await ensureTauriWindow();
    if (!tauriWindow) return () => {};
    try {
        const win = tauriWindow.getCurrentWindow();
        // An older answer can come after a newer one, so only the last one counts.
        let last = 0;
        const read = async () => {
            const asked = ++last;
            const fullscreen = await win.isFullscreen();
            if (asked === last) onChange(fullscreen);
        };
        // Listening comes first, so a change during the first read is not missed.
        const stop = await win.onResized(read);
        await read();
        return stop;
    } catch (e) {
        console.warn('Failed to watch full screen:', e);
        return () => {};
    }
}

// Set the OS/taskbar badge count (no-op outside Tauri)
// macOS: setBadgeLabel, Windows: setOverlayIcon with generated PNG, Linux: setBadgeCount
async function setBadgeCount(opts: { count: number; type: 'notification' | 'unread' }): Promise<void> {
    if (!isTauri()) return;
    await ensureTauriWindow();
    if (!tauriWindow) return;
    try {
        const win = tauriWindow.getCurrentWindow();
        const { count, type } = opts;

        if (isMacOSPlatform()) {
            // macOS: use setBadgeLabel — pass undefined to clear the badge
            if (count > 0) {
                await win.setBadgeLabel(count.toString());
            } else {
                await win.setBadgeLabel(undefined);
            }
        } else if (isWindowsPlatform()) {
            // Windows: setBadgeCount unsupported — use setOverlayIcon with numbered badge PNG
            if (count > 0) {
                const pngBytes = await createOverlayBadgePNG(count, type);
                await win.setOverlayIcon(pngBytes);
            } else {
                await win.setOverlayIcon(undefined);
            }
        } else {
            // Linux: use setBadgeCount (number-based)
            await win.setBadgeCount(count);
        }
    } catch (e) {
        console.warn('Failed to set badge count:', e);
    }
}

export { isTauri, isWindowsTauri, isMacOSTauri, ensureTauriWindow, minimizeWindow, toggleMaximizeWindow, closeWindow, showWindow, watchFullscreen, setBadgeCount };
