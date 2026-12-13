import { writable, get } from 'svelte/store';
import type { Settings } from '#lib/types.ts';
import { isTheme, type Theme } from '#lib/themes.ts';
import { parseJSON, readString, remove, writeJSON } from '#lib/storage.ts';

export const settings = writable<Settings>({
    hostField: '',
    port: '443',
    tls: typeof window !== 'undefined' ? window.location.protocol === 'https:' : false,
    password: '',
    savepassword: false,
    autoconnect: false,
    useTotp: false,
    // Issue #13: one palette per OS scheme. `theme.ts` picks which one is on screen.
    themeDark: 'dark',
    themeLight: 'light',
    fontfamily: '',
    fontsize: '14px',
    customCSS: '',
    iToken: '',
    iAlb: '',
    onlyUnread: false,
    noembed: true,
    alwaysnicklist: false,
    orderbyserver: true,
    readlineBindings: false,
    useFavico: true,
    // On keeps the title as it has been in this client: every unread line counts.
    // Off is the AngularJS behaviour, where only highlights and private messages did.
    titleCountsUnread: true,
    soundnotification: true,
    notificationPermission: 'default',
    enableQuickKeys: true,
    showNicklist: true,
    showQuickKeys: false,
    highlightWords: '',
    debugBuildMetadata: false,
    hotlistsync: true,
    stylizePrivateChats: false,
    enableEmojify: true,
    enableFormatting: true,
    protocol: 'auto',
    // 'number' is the order the sidebar already shows; the buffer-search dialog
    // is the only consumer.
    bufferSearchSort: 'number',
    // On for everyone: a profile saved before this key existed must still read as on.
    warnDuplicateLinks: true
});

// The key the theme store wrote before issue #13 introduced the two slots.
const LEGACY_THEME_KEY = 'gb_theme';
const SETTINGS_KEY = 'gb-settings';

/**
 * Read the pre-slot theme key and remove it.
 *
 * The settings blob owns the theme from #13 on, so this is a one-way move rather
 * than a second source the app keeps consulting.
 */
function takeLegacyThemeKey(): Theme | null {
    const raw = readString(LEGACY_THEME_KEY);
    if (raw === null) return null;
    remove(LEGACY_THEME_KEY);
    return isTheme(raw) ? raw : null;
}

/**
 * Fold a pre-#13 profile into the two theme slots.
 *
 * An older profile had one explicit palette, so it pins both slots: upgrading must
 * not repaint someone's app just because the OS sits in the other scheme. The palette
 * may come from the settings blob's `theme` or from the standalone key the old theme
 * store wrote, the key winning as the later write. A slot naming a palette that no
 * longer exists is dropped so the default applies, and the obsolete `theme` key is
 * removed instead of being carried in the store forever.
 */
function migrateThemeSlots(saved: Record<string, unknown>, legacyThemeKey: Theme | null): Partial<Settings> {
    const migrated: Record<string, unknown> = { ...saved };
    const blobTheme = isTheme(saved.theme) ? saved.theme : null;
    const legacy = legacyThemeKey ?? blobTheme;
    delete migrated.theme;

    if (legacy && !isTheme(migrated.themeDark) && !isTheme(migrated.themeLight)) {
        migrated.themeDark = legacy;
        migrated.themeLight = legacy;
    }
    if (!isTheme(migrated.themeDark)) delete migrated.themeDark;
    if (!isTheme(migrated.themeLight)) delete migrated.themeLight;

    return migrated as Partial<Settings>;
}

/**
 * Read the stored profile once, at import, and fold it into the store.
 *
 * A present-but-unreadable blob is *not* treated as a fresh profile: it logs and
 * leaves the defaults alone, so a half-written settings file cannot silently
 * discard a legacy palette that the absent-key branch would apply.
 */
function loadStoredSettings(): void {
    const legacyTheme = takeLegacyThemeKey();
    const saved = readString(SETTINGS_KEY);
    if (saved) {
        const parsed = parseJSON<Record<string, unknown>>(saved, (e) =>
            console.error('Failed to parse settings from localStorage', e),
        );
        if (parsed && typeof parsed === 'object') {
            settings.set({ ...get(settings), ...migrateThemeSlots(parsed, legacyTheme) });
        }
    } else if (legacyTheme) {
        // A profile that only ever wrote the old theme key still keeps its palette.
        settings.set({ ...get(settings), themeDark: legacyTheme, themeLight: legacyTheme });
    }
}

loadStoredSettings();

export function updateSettings(partial: Partial<Settings>) {
    const current = get(settings);
    const updated = { ...current, ...partial };
    settings.set(updated);
    writeJSON(SETTINGS_KEY, updated);
}

