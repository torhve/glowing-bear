/**
 * A request of a new connection outlives the timer of an old one.
 *
 * Every legacy connection numbers its requests from 1 again, and an answered
 * request leaves its ten second timer running. After a quick reconnect the old
 * timer found a request with its own number and removed it. The answer then had
 * nobody waiting for it and the page stayed on "Connecting…" for good.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { updateSettings } from '#lib/stores/settings.ts';
import { connect as facadeConnect, disconnect as facadeDisconnect } from '#lib/stores/connectionManager.ts';
import { buildMessage } from './buildMessage.ts';

vi.mock('#lib/notifications.ts', () =>
    import('./helpers/mockNotifications.ts').then((m) => m.mockNotifications()));

/** A socket that opens by itself and answers the handshake only when told to. */
class SlowSocket {
    static readonly OPEN = 1;
    static readonly CONNECTING = 0;
    static readonly CLOSED = 3;
    static instances: SlowSocket[] = [];

    readyState = SlowSocket.CONNECTING;
    sent: string[] = [];
    onopen: ((ev: Event) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;

    constructor(public url: string) {
        SlowSocket.instances.push(this);
        queueMicrotask(() => {
            this.readyState = SlowSocket.OPEN;
            this.onopen?.({} as Event);
        });
    }

    send(data: string) {
        this.sent.push(data);
    }

    answerHandshake() {
        const data = buildMessage('1', [{
            type: 'htb',
            content: {
                typeKeys: 'str',
                typeValues: 'str',
                items: [
                    ['password_hash_algo', 'plain'],
                    ['password_hash_iterations', '100000'],
                    ['nonce', 'aabbccddeeff00112233445566778899'],
                    ['totp', 'off'],
                ],
            },
        }]);
        this.onmessage?.({ data } as MessageEvent);
    }

    close() {
        this.readyState = SlowSocket.CLOSED;
    }
}

const PROFILE = {
    host: 'relay.example',
    port: 9001,
    path: 'weechat',
    password: 'testpassword123',
    tls: false,
    noCompression: true,
};

function connect(): SlowSocket {
    facadeConnect(PROFILE).catch(() => undefined);
    return SlowSocket.instances[SlowSocket.instances.length - 1]!;
}

beforeEach(() => {
    SlowSocket.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', SlowSocket);
    updateSettings({ protocol: 'legacy', autoconnect: false, useTotp: false });
});

afterEach(() => {
    facadeDisconnect();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('timers of requests after a reconnect', () => {
    it('an old timer leaves the request of the new connection alone', async () => {
        connect();
        await vi.advanceTimersByTimeAsync(0);
        SlowSocket.instances[0]!.answerHandshake();
        await vi.advanceTimersByTimeAsync(9_900);

        const second = connect();
        // The timer of the first handshake ends here, while the second one waits.
        await vi.advanceTimersByTimeAsync(200);
        expect(second.sent, 'only the handshake went out so far').toHaveLength(1);

        second.answerHandshake();
        await vi.advanceTimersByTimeAsync(50);

        expect(second.sent[1], 'the login follows the answer').toMatch(/^init /);
    });

    it('a request that gets no answer still ends after ten seconds', async () => {
        let error: Error | undefined;
        facadeConnect(PROFILE).catch((e: Error) => { error = e; });

        await vi.advanceTimersByTimeAsync(9_900);
        expect(error).toBeUndefined();

        await vi.advanceTimersByTimeAsync(200);
        expect(error?.message).toBe('Request timeout');
    });
});
