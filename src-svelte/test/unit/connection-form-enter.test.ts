/**
 * Which Enter presses on the connect page start a connection.
 *
 * The page listens on the window, so it sees every key that is not taken by a
 * control. It must connect on a plain Enter and on nothing else: not on Enter
 * with a modifier, not on Enter during an IME composition, not on Enter that
 * belongs to a focused control, and not again while an attempt is under way.
 * A second attempt would cancel the first one and start the handshake over.
 *
 * `connect()` is mocked and never settles, so the form stays in its connecting
 * state for as long as a case needs, and the number of calls is the number of
 * attempts the form started.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import ConnectionForm from '#components/ConnectionForm.svelte';
import { connect } from '#lib/stores/connectionManager.ts';
import { clearErrors, setConnectionStatus } from '#lib/stores/connectionStore.ts';
import { updateSettings } from '#lib/stores/settings.ts';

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

/** Mount the form with a valid host, so a plain Enter would connect. */
function render(): HTMLElement {
    updateSettings({ hostField: 'localhost', port: '9001', tls: false, password: '', savepassword: false, autoconnect: false });
    const target = document.createElement('div');
    document.body.appendChild(target);
    components.push(mount(ConnectionForm, { target, props: {} }));
    flushSync();
    return target;
}

/** Press Enter on an element, the way a key reaches the window listener. */
function pressEnter(on: Element, init: KeyboardEventInit = {}): void {
    on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
    flushSync();
}

beforeEach(() => {
    vi.mocked(connect).mockClear();
    clearErrors();
    setConnectionStatus('disconnected');
});

afterEach(async () => {
    for (const component of components.splice(0)) await unmount(component);
    document.body.replaceChildren();
    setConnectionStatus('disconnected');
});

describe('Enter on the connect page', () => {
    it('connects on a plain Enter outside the controls', () => {
        const page = render();
        pressEnter(page.querySelector('h1') ?? document.body);
        expect(connect).toHaveBeenCalledTimes(1);
    });

    for (const modifier of ['ctrlKey', 'shiftKey', 'altKey', 'metaKey'] as const) {
        it(`does not connect on Enter with ${modifier.replace('Key', '')}`, () => {
            render();
            pressEnter(document.body, { [modifier]: true });
            expect(connect).not.toHaveBeenCalled();
        });
    }

    it('does not connect on the Enter that ends an IME composition', () => {
        render();
        pressEnter(document.body, { isComposing: true });
        expect(connect).not.toHaveBeenCalled();
    });

    it('leaves Enter to a focused control', () => {
        const page = render();
        const summary = page.querySelector('summary');
        expect(summary).not.toBeNull();
        pressEnter(summary!);
        expect(connect).not.toHaveBeenCalled();
    });

    it('starts one attempt, not another while it is under way', () => {
        render();
        pressEnter(document.body);
        pressEnter(document.body);
        pressEnter(document.body);
        expect(connect).toHaveBeenCalledTimes(1);
    });
});
