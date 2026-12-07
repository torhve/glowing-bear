/**
 * The iteration clamp on the legacy transport.
 *
 * The legacy handshake htb type-encodes `password_hash_iterations` as a
 * string on the wire (live probe recorded in api-dossier:
 * `raw/legacy-handshake-types.json`), and the parse before the clamp —
 * `(content?.password_hash_iterations as number) || 0` — handed whatever the
 * server sent straight to crypto: a missing field became 0 and threw
 * `OperationError: iterations cannot be zero`, and a huge count hung the tab.
 * The clamp converts the wire value, range-checks it against the shared
 * PBKDF2 bounds, and rejects out of range through the existing
 * hashAlgorithmDisagree error.
 *
 * These tests drive the real connect() path through a fake socket that answers
 * the handshake, so the clamp is asserted on the legacy path itself — the API
 * transport's clamp is asserted in api-validation.test.ts and api-auth.test.ts.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { connectionState } from '#lib/stores/connectionStore.ts';
import { updateSettings } from '#lib/stores/settings.ts';
import { connect as facadeConnect, disconnect as facadeDisconnect } from '#lib/stores/connectionManager.ts';
import { buildMessage } from './buildMessage.ts';

vi.mock('#lib/notifications.ts', () =>
    import('./helpers/mockNotifications.ts').then((m) => m.mockNotifications()));

/**
 * A socket that answers the legacy handshake with one htb whose values are
 * string-typed, exactly as the live 4.10.1 relay encodes them. Nothing else is
 * answered: the clamp decides before any session traffic would start.
 */
class HandshakeSocket {
    static readonly OPEN = 1;
    static readonly CONNECTING = 0;
    static readonly CLOSED = 3;
    static instances: HandshakeSocket[] = [];
    /** The handshake htb items each socket answers with; a test sets this. */
    static handshakeItems: Array<[string, string]> = [];

    readyState = HandshakeSocket.CONNECTING;
    sentMessages: string[] = [];
    closeCalls: Array<{ code?: number; reason?: string }> = [];
    onopen: ((ev: Event) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;

    constructor(public url: string) {
        HandshakeSocket.instances.push(this);
        // A real socket opens asynchronously; the app assigns its handlers
        // synchronously after construction, so the microtask lands after them.
        queueMicrotask(() => {
            if (this.readyState !== HandshakeSocket.CONNECTING) return;
            this.readyState = HandshakeSocket.OPEN;
            this.onopen?.({} as Event);
        });
    }

    send(data: string | ArrayBuffer) {
        const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
        this.sentMessages.push(text);
        const match = text.match(/^\((\d+)\) (\w+)/);
        const cbId = match?.[1];
        if (match?.[2] !== 'handshake' || cbId === undefined) return;
        const binary = buildMessage(cbId, [{
            type: 'htb',
            content: {
                typeKeys: 'str',
                typeValues: 'str',
                items: HandshakeSocket.handshakeItems,
            },
        }]);
        queueMicrotask(() => {
            this.onmessage?.({ data: binary } as MessageEvent);
        });
    }

    close(code?: number, reason?: string) {
        this.closeCalls.push({ code, reason });
        this.readyState = HandshakeSocket.CLOSED;
        // `close` is not delivered, the same default as the handshake-deadline
        // fake: the rejection under test stays the one the clamp produced.
    }

    addEventListener() {}
    removeEventListener() {}
}

const PROFILE = {
    host: 'relay.example',
    port: 9001,
    path: 'weechat',
    password: 'testpassword123',
    tls: false,
    noCompression: true,
};

/** The handshake the live relay answers with; the count is `undefined` when omitted. */
function relayHandshake(iterations: string | undefined): Array<[string, string]> {
    const items: Array<[string, string]> = [['password_hash_algo', 'pbkdf2+sha256']];
    if (iterations !== undefined) items.push(['password_hash_iterations', iterations]);
    items.push(['nonce', 'aabbccddeeff00112233445566778899']);
    items.push(['totp', 'off']);
    return items;
}

/** Track a promise's outcome and error without awaiting it. */
function capture(p: Promise<void>): {
    outcome: () => 'pending' | 'resolved' | 'rejected';
    error: () => Error | undefined;
} {
    let outcome: 'pending' | 'resolved' | 'rejected' = 'pending';
    let error: Error | undefined;
    p.then(() => (outcome = 'resolved'), (e) => { outcome = 'rejected'; error = e as Error; });
    return { outcome: () => outcome, error: () => error };
}

function lastSocket(): HandshakeSocket {
    const socket = HandshakeSocket.instances[HandshakeSocket.instances.length - 1];
    if (!socket) throw new Error('connect() did not open a socket');
    return socket;
}

/**
 * Run the connect() chain until `done` holds or the round cap is reached.
 * Up to the init send every step is a microtask — the native derivation
 * path is synchronous — and fake timers keep the 5 ms init settle and the
 * 10 s request timeouts from firing mid-assertion. A cap hit falls through
 * to the assertions, which name what they expected.
 */
async function flushUntil(done: () => boolean, maxRounds = 200) {
    for (let i = 0; i < maxRounds; i++) {
        if (done()) return;
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
    }
}

/** Whether any fake socket received an init send. */
function initWasSent(): boolean {
    return HandshakeSocket.instances.some((s) => s.sentMessages.some((m) => m.startsWith('init ')));
}

beforeEach(() => {
    HandshakeSocket.instances = [];
    HandshakeSocket.handshakeItems = relayHandshake('100000');
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', HandshakeSocket);
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('this test must not probe'))));
    updateSettings({ protocol: 'legacy', autoconnect: false, useTotp: false });
});

afterEach(() => {
    facadeDisconnect();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('the legacy iteration clamp', () => {
    it('derives with the wire count when the relay sends it string-typed', async () => {
        // Native derivation: the pure-JS PBKDF2 runs synchronously, so the
        // whole chain to the init send stays inside fake timers.
        const subtle = globalThis.crypto.subtle;
        Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true });
        try {
            const attempt = capture(facadeConnect(PROFILE));
            await flushUntil(initWasSent);
            const socket = lastSocket();
            expect(socket.sentMessages[0], 'the fake relay must have been asked to handshake')
                .toMatch(/^\(1\) handshake/);
            const initMsg = socket.sentMessages.find((m) => m.startsWith('init ')) ?? '';
            expect(initMsg, 'the clamp let the string-typed wire count through to derivation')
                .not.toBe('');
            // The init payload carries the wire count unchanged:
            // `pbkdf2+sha256:<salt>:<count>:<hash>`.
            expect(initMsg).toMatch(/pbkdf2\+sha256:[0-9a-f]+:100000:[0-9a-f]+/);
            expect(attempt.outcome(), 'the session is not complete; the attempt stays pending')
                .toBe('pending');
        } finally {
            Object.defineProperty(globalThis.crypto, 'subtle', { value: subtle, configurable: true });
        }
    });

    it('rejects a count below the floor before any derivation', async () => {
        HandshakeSocket.handshakeItems = relayHandshake('999');
        const attempt = capture(facadeConnect(PROFILE));
        await flushUntil(() => attempt.outcome() !== 'pending');
        expect(attempt.outcome(), 'the clamp must settle the attempt').toBe('rejected');
        expect(attempt.error()?.message).toContain('password_hash_iterations');
        expect(get(connectionState).errors.hashAlgorithmDisagree).toBe(true);
        expect(lastSocket().sentMessages.some((m) => m.startsWith('init ')),
            'a refused count must not reach derivation').toBe(false);
    });

    it('rejects a count above the ceiling before any derivation', async () => {
        HandshakeSocket.handshakeItems = relayHandshake('10000001');
        const attempt = capture(facadeConnect(PROFILE));
        await flushUntil(() => attempt.outcome() !== 'pending');
        expect(attempt.outcome(), 'the clamp must settle the attempt').toBe('rejected');
        expect(attempt.error()?.message).toContain('password_hash_iterations');
        expect(get(connectionState).errors.hashAlgorithmDisagree).toBe(true);
        expect(lastSocket().sentMessages.some((m) => m.startsWith('init ')),
            'a refused count must not reach derivation').toBe(false);
    });

    it('treats a missing count as a negotiation error, not as 0 fed to crypto', async () => {
        HandshakeSocket.handshakeItems = relayHandshake(undefined);
        const attempt = capture(facadeConnect(PROFILE));
        await flushUntil(() => attempt.outcome() !== 'pending');
        expect(attempt.outcome(), 'the clamp must settle the attempt').toBe('rejected');
        const message = attempt.error()?.message ?? '';
        expect(message).toContain('password_hash_iterations');
        expect(message, 'the old `|| 0` fed zero into crypto and threw an OperationError')
            .not.toMatch(/iterations cannot be zero/);
        expect(get(connectionState).errors.hashAlgorithmDisagree).toBe(true);
    });
});