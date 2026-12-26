// macOS draws the About panel by itself. In the macOS app it follows the color mode of the app.

import type { ThemeMode } from '#lib/themes.ts';
import { ensureTauriWindow, isMacOSTauri } from '#lib/tauriWindow.ts';

/** No-op outside the macOS app. In the system mode the system decides again. */
export async function syncNativeTheme(mode: ThemeMode): Promise<void> {
    if (!isMacOSTauri()) return;
    const tauri = await ensureTauriWindow();
    try {
        await tauri?.getCurrentWindow().setTheme(mode === 'system' ? null : mode);
    } catch (e) {
        console.warn('Failed to set the theme of the window:', e);
    }
}
