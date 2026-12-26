import { writable, get } from 'svelte/store';
import type { Settings } from '#lib/types.ts';
import { isTheme, themeKind, type Theme } from '#lib/themes.ts';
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
    themeMode: 'system',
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

    // Before the mode existed, one palette in both slots was the way to keep one look.
    // Such a profile gets the mode of that palette, so the look stays. The same goes
    // for a mode whose slot holds a palette of the other kind. An older version, which
    // knows only the slots, can leave one there.
    const { themeDark, themeLight } = { ...get(settings), ...migrated } as Settings;
    const mode = migrated.themeMode;
    const fits = mode === 'system'
        || (mode === 'dark' && themeKind(themeDark) === 'dark')
        || (mode === 'light' && themeKind(themeLight) === 'light');
    if (!fits) migrated.themeMode = themeDark === themeLight ? themeKind(themeDark) : 'system';

    return migrated as Partial<Settings>;
}

/**
 * Read the stored profile once, at import, and fold it into the store.
 *
 * A present-but-unreadable blob is *not* treated as a fresh profile: it logs and
 * leaves the defaults and the storage alone, so a half-written settings file cannot
 * silently discard a legacy palette that the absent-key branch would apply.
 *
 * The settings blob owns the theme from #13 on, so the pre-slot key is moved there
 * once rather than being a second source the app keeps consulting.
 */
function loadStoredSettings(): void {
    const legacyKey = readString(LEGACY_THEME_KEY);
    const saved = readString(SETTINGS_KEY);
    if (!saved && legacyKey === null) return;

    // A profile that only ever wrote the old theme key still keeps its palette.
    const parsed = saved
        ? parseJSON<Record<string, unknown>>(saved, (e) =>
            console.error('Failed to parse settings from localStorage', e),
        )
        : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

    const legacyTheme = isTheme(legacyKey) ? legacyKey : null;
    const migrated = migrateThemeSlots(parsed, legacyTheme);
    settings.set({ ...get(settings), ...migrated });

    // Without the key only the settings can tell the next start about the palette, so they
    // are written first. This runs at import, where an error would stop the whole app. In a
    // full storage the key stays and the next start tries again.
    if (legacyTheme) {
        try {
            writeJSON(SETTINGS_KEY, migrated);
        } catch (e) {
            console.error('Failed to move the old theme key into the settings', e);
            return;
        }
    }
    remove(LEGACY_THEME_KEY);
}

loadStoredSettings();

export function updateSettings(partial: Partial<Settings>) {
    const current = get(settings);
    const updated = { ...current, ...partial };
    settings.set(updated);
    writeJSON(SETTINGS_KEY, updated);
}

