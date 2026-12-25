/**
 * The help panels under the connect form and the notes under its checkboxes.
 *
 * About names the version from package.json and links to its release notes.
 * Install app explains how to install Glowing Bear, so it shows only where it is
 * not installed yet: in a plain browser tab, but not in the desktop app and not
 * in a web app opened from its own window, which matches (display-mode: standalone).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import ConnectionForm from '#components/ConnectionForm.svelte';
import { updateSettings } from '#lib/stores/settings.ts';
import { version } from '../../../package.json';

const tauri = vi.hoisted(() => ({ on: false }));

vi.mock('#lib/tauriWindow.ts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('#lib/tauriWindow.ts')>()),
    isTauri: () => tauri.on,
}));

vi.mock('#lib/stores/connectionManager.ts', () => ({
    connect: vi.fn(() => new Promise(() => {})),
    pendingRetry: vi.fn(() => ({ active: false })),
    disconnect: vi.fn(),
    switchBuffer: vi.fn(),
    getSession: vi.fn(() => null),
}));

vi.mock('#lib/notifications.ts', async () => (await import('./helpers/mockNotifications.ts')).mockNotifications());

vi.mock('#lib/toast.ts', () => ({ addToast: vi.fn() }));

const components: Record<string, unknown>[] = [];

/** Mount the form and return its container. */
function render(): HTMLElement {
    updateSettings({ hostField: '', port: '9001', tls: false, password: '', savepassword: false, autoconnect: false });
    const target = document.createElement('div');
    document.body.appendChild(target);
    components.push(mount(ConnectionForm, { target, props: {} }));
    flushSync();
    return target;
}

/** The titles of the help panels, in page order. */
function panelTitles(root: HTMLElement): string[] {
    return [...root.querySelectorAll('details > summary')].map((summary) => summary.textContent?.trim() ?? '');
}

/** Make matchMedia answer one query as matching and every other one as not. */
function matchOnly(matching: string): void {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
        media: query,
        matches: query === matching,
        addEventListener: () => {},
        removeEventListener: () => {},
    }) as unknown as MediaQueryList);
}

/** The test handle of the matchMedia fake in setup.ts, which flips the OS scheme. */
function setPrefersDark(dark: boolean): void {
    (window as Window & { __setPrefersColorSchemeDark?: (dark: boolean) => void }).__setPrefersColorSchemeDark?.(dark);
}

afterEach(async () => {
    for (const component of components.splice(0)) await unmount(component);
    document.body.replaceChildren();
    tauri.on = false;
    setPrefersDark(false);
    vi.restoreAllMocks();
});

describe('About', () => {
    it('shows the version from package.json and links to its release', () => {
        const line = render().querySelector('[data-testid="app-version"]');
        expect(line?.textContent).toBe(`Version ${version} · What's new`);
        expect(line?.querySelector('a')?.getAttribute('href')).toBe(`https://github.com/torhve/glowing-bear/releases/tag/v${version}`);
    });
});

describe('Notes under the checkboxes', () => {
    it('says what a missing TLS and a saved password mean only while it is true', () => {
        const root = render();
        const note = (id: string) => root.querySelector(`#${id}-note`)?.textContent;
        const click = (id: string) => { root.querySelector<HTMLInputElement>(`#${id}`)?.click(); flushSync(); };

        expect(note('tls')).toContain('Without TLS');
        expect(note('savepassword')).toBeUndefined();
        click('tls');
        click('savepassword');
        expect(note('tls')).toBeUndefined();
        expect(note('savepassword')).toContain('unencrypted');
    });
});

describe('Install app', () => {
    it('shows in a plain browser tab', () => {
        expect(panelTitles(render())).toEqual(['About', 'Getting started', 'Keyboard shortcuts', 'Install app', 'Get involved']);
    });

    it('still shows when the system prefers a dark scheme', () => {
        // The matchMedia fake from setup.ts must not answer other queries with the scheme.
        setPrefersDark(true);
        expect(panelTitles(render())).toContain('Install app');
    });

    it('hides in a web app opened from its own window', () => {
        matchOnly('(display-mode: standalone)');
        expect(panelTitles(render())).not.toContain('Install app');
    });

    it('hides in the desktop app', () => {
        tauri.on = true;
        expect(panelTitles(render())).not.toContain('Install app');
    });
});
