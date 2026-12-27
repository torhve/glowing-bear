// The color mode in Settings: System, Light or Dark, and the theme of the last two.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync } from 'svelte';
import { get } from 'svelte/store';
import SettingsModal from '#components/SettingsModal.svelte';
import { settings, updateSettings } from '#lib/stores/settings.ts';
import type { Theme, ThemeMode } from '#lib/themes.ts';
import { mountHarness } from './helpers/mountComponent.ts';

const { render, teardown } = mountHarness();

const fields = (target: HTMLElement) =>
    [...target.querySelectorAll<HTMLSelectElement>('[data-settings-section="appearance"] select')];

const chosen = (target: HTMLElement) => fields(target).map((field) => field.value);

const palettes = (target: HTMLElement) => fields(target).flatMap((field) => [...field.options].map((o) => o.value));

const checked = (target: HTMLElement) =>
    [...target.querySelectorAll<HTMLInputElement>('input[name="themeMode"]')].filter((i) => i.checked).map((i) => i.value);

function pick(target: HTMLElement, mode: ThemeMode) {
    target.querySelector<HTMLInputElement>(`[data-testid="theme-mode-${mode}"]`)!.click();
    flushSync();
}

function choose(target: HTMLElement, theme: Theme) {
    const field = target.querySelector<HTMLSelectElement>('#theme-selector')!;
    field.value = theme;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
}

function open() {
    const target = render(SettingsModal, {});
    flushSync();
    return target;
}

beforeEach(() => updateSettings({ themeMode: 'system', themeDark: 'dark', themeLight: 'light' }));
afterEach(teardown);

describe('the color mode', () => {
    it('has one theme field in Light and Dark and none in System', () => {
        const target = open();
        expect(checked(target)).toEqual(['system']);
        expect(chosen(target)).toEqual([]);

        pick(target, 'light');
        expect(get(settings).themeMode).toBe('light');
        expect(chosen(target)).toEqual(['light']);

        pick(target, 'dark');
        expect(get(settings).themeMode).toBe('dark');
        expect(chosen(target)).toEqual(['dark']);

        pick(target, 'system');
        expect(get(settings).themeMode).toBe('system');
        expect(chosen(target)).toEqual([]);
    });

    it('offers light palettes in Light and dark ones in Dark', () => {
        const light = ['light', 'base16-light', 'base16-solarized-light'];
        const target = open();

        pick(target, 'light');
        expect(palettes(target)).toEqual(light);

        pick(target, 'dark');
        expect(palettes(target)).toHaveLength(13);
        expect(palettes(target).some((name) => light.includes(name))).toBe(false);
    });

    it('chooses the palette of the picked mode, and System keeps both', () => {
        const target = open();
        pick(target, 'dark');
        choose(target, 'black');
        expect(get(settings)).toMatchObject({ themeDark: 'black', themeLight: 'light' });

        pick(target, 'light');
        choose(target, 'base16-light');
        expect(get(settings)).toMatchObject({ themeDark: 'black', themeLight: 'base16-light' });

        pick(target, 'system');
        expect(get(settings)).toMatchObject({ themeMode: 'system', themeDark: 'black', themeLight: 'base16-light' });
    });

    it('brings what its name says to a profile with one palette in both slots', () => {
        updateSettings({ themeMode: 'dark', themeDark: 'cendre', themeLight: 'cendre' });
        const target = open();

        pick(target, 'light');
        expect(get(settings)).toMatchObject({ themeMode: 'light', themeDark: 'cendre', themeLight: 'light' });
        expect(chosen(target)).toEqual(['light']);

        pick(target, 'system');
        expect(get(settings)).toMatchObject({ themeMode: 'system', themeDark: 'cendre', themeLight: 'light' });
    });

    it('leaves two dark palettes alone until a mode is picked', () => {
        updateSettings({ themeDark: 'black', themeLight: 'cendre' });
        const target = open();
        expect(get(settings)).toMatchObject({ themeMode: 'system', themeDark: 'black', themeLight: 'cendre' });

        pick(target, 'light');
        expect(get(settings)).toMatchObject({ themeMode: 'light', themeDark: 'black', themeLight: 'light' });
    });

    it('goes back to System with a reset', () => {
        updateSettings({ themeMode: 'dark' });
        const target = open();
        expect(checked(target)).toEqual(['dark']);

        target.querySelector<HTMLButtonElement>('[data-testid="reset-settings-button"]')!.click();
        flushSync();
        expect(get(settings).themeMode).toBe('system');
        expect(checked(target)).toEqual(['system']);
        expect(chosen(target)).toEqual([]);
    });
});
