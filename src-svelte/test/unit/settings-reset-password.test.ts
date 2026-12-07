/**
 * Reset to Defaults must clear the stored password.
 *
 * `updateSettings()` merges, so a reset that omits the `password` key leaves the
 * stored secret in the `gb-settings` blob even though `savepassword` goes false.
 * The claim is about what persists: both the live store and the serialized blob
 * are read, because the blob is what survives the page.
 *
 * Scope is a judgement call, not a security claim: the reset clears `password`
 * and `autoconnect` but keeps `hostField`, `port` and `tls` — a user who pressed
 * Reset is not asking to retype their relay address.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { flushSync } from 'svelte';
import SettingsModal from '#components/SettingsModal.svelte';
import { settings, updateSettings } from '#lib/stores/settings.ts';
import { mountHarness } from './helpers/mountComponent.ts';

const { render, teardown } = mountHarness();

const SENTINEL = 'reset-test-secret-not-a-real-password';

beforeEach(() => {
    updateSettings({ password: SENTINEL, savepassword: true, autoconnect: true });
});

afterEach(() => {
    updateSettings({ password: '', savepassword: false, autoconnect: false });
    void teardown();
});

describe('Reset to Defaults clears the password', () => {
    it('leaves neither the store nor the serialized blob holding it', () => {
        const target = render(SettingsModal, {});
        const button = target.querySelector<HTMLButtonElement>('[data-testid="reset-settings-button"]');
        if (!button) throw new Error('no [data-testid="reset-settings-button"] in the settings dialog');
        button.click();
        flushSync();

        expect(get(settings).password, 'the store kept the password after reset').toBe('');
        expect(get(settings).autoconnect).toBe(false);
        expect(get(settings).savepassword).toBe(false);

        const blob = localStorage.getItem('gb-settings') ?? '';
        expect(blob, 'the serialized settings blob kept the password after reset').not.toContain(SENTINEL);
    });
});