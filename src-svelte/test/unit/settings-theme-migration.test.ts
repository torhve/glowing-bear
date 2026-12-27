import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { settings } from '#lib/stores/settings.ts';

/**
 * Reload settings.ts the way a fresh page would.
 *
 * The migration runs once, at module load, from what is in localStorage. Each test
 * therefore gets a clean storage and a fresh module graph — the only way to observe
 * what an upgrade from a pre-slot profile does.
 */
async function loadSettingsModule() {
    vi.resetModules();
    const fresh = await import('#lib/stores/settings.ts');
    return fresh.settings;
}

beforeEach(() => {
    localStorage.clear();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('theme slots (issue #13)', () => {
    it('defaults a fresh profile to dark for dark mode and light for light mode', async () => {
        const store = await loadSettingsModule();
        expect(get(store).themeDark).toBe('dark');
        expect(get(store).themeLight).toBe('light');
    });

    it('keeps a profile that already stores both slots', async () => {
        localStorage.setItem('gb-settings', JSON.stringify({
            themeDark: 'catppuccin-mocha',
            themeLight: 'base16-solarized-light',
        }));
        const store = await loadSettingsModule();
        expect(get(store).themeDark).toBe('catppuccin-mocha');
        expect(get(store).themeLight).toBe('base16-solarized-light');
    });

    it('pins both slots to a pre-slot theme from the settings blob', async () => {
        localStorage.setItem('gb-settings', JSON.stringify({ theme: 'catppuccin-frappe' }));
        const store = await loadSettingsModule();
        expect(get(store).themeDark).toBe('catppuccin-frappe');
        expect(get(store).themeLight).toBe('catppuccin-frappe');
        // The obsolete key must not survive into the store.
        expect(get(store)).not.toHaveProperty('theme');
    });

    it('pins both slots to the pre-slot theme from the old gb_theme key', async () => {
        localStorage.setItem('gb_theme', 'blue-modern');
        const store = await loadSettingsModule();
        expect(get(store).themeDark).toBe('blue-modern');
        expect(get(store).themeLight).toBe('blue-modern');
        // The key is a one-way move: it is read, then removed.
        expect(localStorage.getItem('gb_theme')).toBeNull();
    });

    it('still knows the palette of the old key at the next start', async () => {
        localStorage.setItem('gb-settings', JSON.stringify({ fontsize: '16px' }));
        localStorage.setItem('gb_theme', 'blue-modern');
        await loadSettingsModule();
        const store = await loadSettingsModule();
        expect(get(store)).toMatchObject({ themeDark: 'blue-modern', themeLight: 'blue-modern', fontsize: '16px' });
    });

    it('keeps the old key and the settings that cannot be read', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        localStorage.setItem('gb-settings', '{"hostField":');
        localStorage.setItem('gb_theme', 'blue-modern');
        const store = await loadSettingsModule();
        expect(get(store).themeDark).toBe('dark');
        expect(localStorage.getItem('gb-settings')).toBe('{"hostField":');
        expect(localStorage.getItem('gb_theme')).toBe('blue-modern');
    });

    it('starts with the palette of the old key when the storage is full, and tries again next time', async () => {
        localStorage.setItem('gb_theme', 'blue-modern');
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('full', 'QuotaExceededError');
        });
        expect(get(await loadSettingsModule()).themeDark).toBe('blue-modern');
        expect(localStorage.getItem('gb_theme')).toBe('blue-modern');

        full.mockRestore();
        expect(get(await loadSettingsModule()).themeDark).toBe('blue-modern');
        expect(localStorage.getItem('gb_theme')).toBeNull();
        expect(get(await loadSettingsModule()).themeDark).toBe('blue-modern');
    });

    it('does not take a list for the settings', async () => {
        localStorage.setItem('gb-settings', '["dark"]');
        localStorage.setItem('gb_theme', 'blue-modern');
        const store = await loadSettingsModule();
        expect(get(store)).not.toHaveProperty('0');
        expect(localStorage.getItem('gb-settings')).toBe('["dark"]');
        expect(localStorage.getItem('gb_theme')).toBe('blue-modern');
    });

    it('lets already-stored slots beat a stray gb_theme key', async () => {
        localStorage.setItem('gb-settings', JSON.stringify({
            themeDark: 'black',
            themeLight: 'cendre',
        }));
        localStorage.setItem('gb_theme', 'blue-modern');
        const store = await loadSettingsModule();
        expect(get(store).themeDark).toBe('black');
        expect(get(store).themeLight).toBe('cendre');
        expect(localStorage.getItem('gb_theme')).toBeNull();
    });

    it('drops a slot that names a palette that no longer exists', async () => {
        localStorage.setItem('gb-settings', JSON.stringify({
            themeDark: 'no-such-palette',
            themeLight: 'base16-light',
        }));
        const store = await loadSettingsModule();
        expect(get(store).themeDark).toBe('dark');
        expect(get(store).themeLight).toBe('base16-light');
    });

    it('ignores a gb_theme key holding something that was never a palette', async () => {
        localStorage.setItem('gb_theme', 'garbage');
        const store = await loadSettingsModule();
        expect(get(store).themeDark).toBe('dark');
        expect(get(store).themeLight).toBe('light');
        expect(localStorage.getItem('gb_theme')).toBeNull();
    });

    it('persists slot edits to the settings blob', async () => {
        const { updateSettings } = await import('#lib/stores/settings.ts');
        updateSettings({ themeLight: 'cendre' });
        const saved = JSON.parse(localStorage.getItem('gb-settings') ?? '{}');
        expect(saved.themeLight).toBe('cendre');
        expect(saved.themeDark).toBe('dark');
    });

    it('leaves the default settings object intact for the rest of the profile', async () => {
        localStorage.setItem('gb-settings', JSON.stringify({ theme: 'black' }));
        const store = await loadSettingsModule();
        expect(get(store).useFavico).toBe(true);
        expect(get(store).protocol).toBe('auto');
    });
});

describe('the mode of a profile that never stored one', () => {
    const modeOf = async (saved: Record<string, unknown>) => {
        localStorage.setItem('gb-settings', JSON.stringify(saved));
        return get(await loadSettingsModule()).themeMode;
    };

    it('is system for a fresh profile', async () => {
        expect(get(await loadSettingsModule()).themeMode).toBe('system');
    });

    // One palette in both slots was the way to keep one look, so it has to stay on
    // screen. Two different ones followed the system, also when both were dark.
    it.each([
        ['dark', { themeDark: 'cendre', themeLight: 'cendre' }],
        ['light', { themeDark: 'base16-light', themeLight: 'base16-light' }],
        ['dark', { theme: 'catppuccin-frappe' }],
        ['light', { theme: 'light' }],
        ['system', { themeDark: 'black', themeLight: 'light' }],
        ['system', { themeDark: 'black', themeLight: 'cendre' }],
        ['system', { fontsize: '16px' }],
    ])('is %s for %o', async (mode, saved) => {
        expect(await modeOf(saved)).toBe(mode);
    });

    it('is the kind of the old standalone palette', async () => {
        localStorage.setItem('gb_theme', 'blue-modern');
        expect(get(await loadSettingsModule()).themeMode).toBe('dark');
    });

    it('stays as stored, and an unknown one is worked out again', async () => {
        const slots = { themeDark: 'cendre', themeLight: 'cendre' };
        expect(await modeOf({ ...slots, themeMode: 'system' })).toBe('system');
        expect(await modeOf({ ...slots, themeMode: 'dark' })).toBe('dark');
        expect(await modeOf({ ...slots, themeMode: 'sepia' })).toBe('dark');
    });

    // Settings offer only palettes of the kind that the mode names. An older version
    // knows nothing about the mode and lets any palette into either slot.
    it.each([
        ['light', { themeMode: 'dark', themeDark: 'base16-light', themeLight: 'base16-light' }],
        ['dark', { themeMode: 'light', themeDark: 'cendre', themeLight: 'cendre' }],
        ['system', { themeMode: 'light', themeDark: 'black', themeLight: 'cendre' }],
        ['system', { themeMode: 'dark', themeDark: 'base16-light', themeLight: 'light' }],
    ])('is %s when the theme of the stored mode is of the other kind, %o', async (mode, saved) => {
        expect(await modeOf(saved)).toBe(mode);
    });

    it('does not mind the palette of the mode that is not on', async () => {
        expect(await modeOf({ themeMode: 'light', themeDark: 'base16-light', themeLight: 'light' })).toBe('light');
    });
});

describe('an option added after a profile was saved', () => {
    it('warns about a duplicate link for a profile saved before the option existed', async () => {
        // `warnDuplicateLinks` is optional in `Settings` so an older profile keeps loading;
        // the reader of the setting still has to get an answer. A profile that names every
        // other key and not this one is exactly what an upgrade hands the app.
        localStorage.setItem('gb-settings', JSON.stringify({
            hostField: 'relay.example',
            port: '443',
            tls: true,
            themeDark: 'catppuccin-mocha',
            themeLight: 'base16-solarized-light',
            noembed: false,
        }));
        const store = await loadSettingsModule();
        expect(get(store)).not.toHaveProperty('theme');
        expect(get(store).noembed, 'the stored answers still load').toBe(false);
        expect(get(store).warnDuplicateLinks, 'a profile that never saw the option warns on').toBe(true);
    });

    it('keeps a profile that turned the duplicate-link warning off', async () => {
        localStorage.setItem('gb-settings', JSON.stringify({ warnDuplicateLinks: false }));
        const store = await loadSettingsModule();
        expect(get(store).warnDuplicateLinks).toBe(false);
    });
});
