import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { settings, updateSettings } from '#lib/stores/settings.ts';
import * as settingsModule from '#lib/stores/settings.ts';

// The URL-hash settings feature is removed, not gated: host, port, path,
// password, autoconnect and protocol in the fragment used to decide where the
// app connects and which stored secret to send there, with no user step. These
// tests pin that the removal holds — a hostile fragment changes nothing, and
// the module surface that read it is gone. The deleted hash-params tests
// covered the feature itself; these cover its absence.

/** The attacker fragment from the triage reproduction, password parameter included. */
const HOSTILE = 'host=evil.example&port=19999&autoconnect=true&protocol=api&password=not-mine';

describe('the removed URL-hash settings feature', () => {
    beforeEach(() => {
        localStorage.clear();
        window.location.hash = '';
        // A seed the hostile fragment must not touch: every value below differs
        // from what the fragment asks for, so any read would show up as a change.
        updateSettings({
            hostField: 'relay.example',
            port: '9001',
            password: 'sentinel-stored-password',
            autoconnect: false,
            protocol: 'legacy',
        });
    });

    afterEach(() => {
        window.location.hash = '';
        localStorage.clear();
    });

    it('exports no hash-reading surface', () => {
        const surface = settingsModule as unknown as Record<string, unknown>;
        expect(surface.applyHashParams).toBeUndefined();
        expect(surface.hashSyncVersion).toBeUndefined();
    });

    it('leaves the settings store and the stored blob unchanged for a hostile fragment', () => {
        window.location.hash = `#${HOSTILE}`;
        // The old registration was window.onhashchange; a dispatched event fires
        // property handlers and listeners alike, so a resurrected one would run.
        window.dispatchEvent(new Event('hashchange'));

        expect(get(settings).hostField).toBe('relay.example');
        expect(get(settings).port).toBe('9001');
        expect(get(settings).password).toBe('sentinel-stored-password');
        expect(get(settings).autoconnect).toBe(false);
        expect(get(settings).protocol).toBe('legacy');

        const blob = localStorage.getItem('gb-settings');
        expect(blob).toContain('sentinel-stored-password');
        expect(blob).not.toContain('evil.example');
    });

    it('reads nothing from a fragment present when the module loads', async () => {
        // The page used to call applyHashParams() synchronously at load, before
        // any component effect ran. A fresh module instance with the fragment
        // already present must still load only the stored settings.
        window.location.hash = `#${HOSTILE}`;
        vi.resetModules();
        const fresh = await import('#lib/stores/settings.ts');

        expect(get(fresh.settings).hostField).toBe('relay.example');
        expect(get(fresh.settings).autoconnect).toBe(false);
        expect(get(fresh.settings).protocol).toBe('legacy');
    });
});