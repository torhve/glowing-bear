/**
 * The legacy transport authenticates with every hash algorithm it advertises.
 *
 * `initializeSHA()` asked Web Crypto for `method.toUpperCase()` — 'SHA256' /
 * 'SHA512' — and digest() only knows the hyphenated names, so it threw
 * NotSupportedError. crypto.subtle exists in every modern browser over HTTPS
 * and on localhost, so a relay configured to plain sha256 or sha512 never
 * authenticated: the attempt rejected before any init payload.
 *
 * These tests drive the real connect() path with Node's Web Crypto installed
 * — the secure context every browser has — and assert that every algorithm
 * the transport advertises produces its init payload instead of a rejection.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { updateSettings } from '#lib/stores/settings.ts';
import { connect as facadeConnect, disconnect as facadeDisconnect } from '#lib/stores/connectionManager.ts';
import { buildMessage } from './buildMessage.ts';

vi.mock('#lib/notifications.ts', () =>
    import('./helpers/mockNotifications.ts').then((m) => m.mockNotifications()));

// jsdom provides no crypto.subtle; install Node's Web Crypto implementation so
// these tests exercise the secure-context path — the path the bug lived on.
if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

/**
 * A socket that answers the legacy handshake with one htb whose values are
 * string-typed, exactly as the live 4.10.1 relay encodes them. Nothing else is
 * answered: the algorithm branch decides before any session traffic would
 * start.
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
        // fake: the outcome under test stays the one the algorithm branch made.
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

/** The handshake a live relay answers with, for one selected algorithm. */
function relayHandshake(algo: string): Array<[string, string]> {
    return [
        ['password_hash_algo', algo],
        ['password_hash_iterations', '1000'],
        ['nonce', 'aabbccddeeff00112233445566778899'],
        ['totp', 'off'],
    ];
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

// The real clock, taken before any test installs fake timers.
const realSetTimeout = globalThis.setTimeout;
const realNow = Date.now;

/**
 * Run the connect() chain until `done` holds or the deadline passes.
 * Fake timers keep the 5 ms init settle and the 10 s request timeouts from
 * firing mid-assertion. A Web Crypto promise settles when its worker thread
 * is done, which no number of microtask rounds can promise, so each round
 * also waits a real millisecond. A deadline hit falls through to the
 * assertions, which name what they expected.
 */
async function flushUntil(done: () => boolean, timeoutMs = 5000) {
    const deadline = realNow() + timeoutMs;
    while (!done() && realNow() < deadline) {
        await vi.advanceTimersByTimeAsync(0);
        if (done()) return;
        await new Promise((resolve) => realSetTimeout(resolve, 1));
    }
}

/** Whether any fake socket received an init send. */
function initWasSent(): boolean {
    return HandshakeSocket.instances.some((s) => s.sentMessages.some((m) => m.startsWith('init ')));
}

beforeEach(() => {
    HandshakeSocket.instances = [];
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

describe('the legacy init payload', () => {
    // The algorithms the transport advertises in a secure context, and the init
    // payload each one must produce. The hash lengths pin the digest: SHA-256
    // is 32 bytes, SHA-512 is 64; the PBKDF2 salt is the 16-byte server nonce,
    // the 0x3A separator and a 16-byte client nonce — 33 bytes, 66 hex.
    const advertised: Array<{ algo: string; initPattern: RegExp }> = [
        { algo: 'plain', initPattern: /password_hash=plain:testpassword123/ },
        { algo: 'sha256', initPattern: /password_hash=sha256:[0-9a-f]{64}/ },
        { algo: 'sha512', initPattern: /password_hash=sha512:[0-9a-f]{128}/ },
        { algo: 'pbkdf2+sha256', initPattern: /password_hash=pbkdf2\+sha256:[0-9a-f]{66}:1000:[0-9a-f]{64}/ },
        { algo: 'pbkdf2+sha512', initPattern: /password_hash=pbkdf2\+sha512:[0-9a-f]{66}:1000:[0-9a-f]{128}/ },
    ];

    it.each(advertised)('is produced for the $algo algorithm', async ({ algo, initPattern }) => {
        HandshakeSocket.handshakeItems = relayHandshake(algo);
        const attempt = capture(facadeConnect(PROFILE));
        // Flush until the payload is out or the attempt settled — settling is
        // the failure the bug produced, so the predicate accepts either and
        // the assertions below name which one happened.
        await flushUntil(() => initWasSent() || attempt.outcome() !== 'pending');
        const initMsg = lastSocket().sentMessages.find((m) => m.startsWith('init ')) ?? '';
        expect(initMsg, `the ${algo} algorithm must produce its init payload`)
            .toMatch(initPattern);
        expect(attempt.outcome(), `authenticating with ${algo} must not reject the attempt`)
            .toBe('pending');
    });
});