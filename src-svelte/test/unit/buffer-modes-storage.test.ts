// Channel modes storage on both transports.
//
// WeeChat reports the IRC channel mode string on the buffer itself ("+nt").
// The shape rules these tests pin come from the measured wire (api-dossier
// buffer inventory + gbtest frames):
//   - The API relay always carries `modes` as a string; "" is the server
//     saying "no modes", and every buffer_* change event body is a full
//     snapshot, so modes updates arrive through the same authoritative merge.
//   - The legacy hdata carries `modes` only from WeeChat 4.3; a row without
//     the field means the server said nothing and must not erase what a
//     signal already delivered.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { buffers, createBuffer } from '#lib/stores/models.ts';
import { createApiStoreReducers, storeKeyForBufferId } from '#lib/api/api-store-reducers.ts';
import { handleBufferOpened, handleBufferInfo, handleBufferModesChanged } from '#lib/stores/handlers.ts';
import { apiBuffer } from './apiFixtures.ts';
import type { ApiReducers } from '#lib/api/api-contracts.ts';
import type { ApiBufferId } from '#lib/api/api-ids.ts';
import type { BufferMessage, ProtocolMessage } from '#lib/types.ts';

vi.mock('#lib/notifications.ts', async () => (await import('./helpers/mockNotifications.ts')).mockNotifications());
vi.mock('#lib/windowFocus.ts', () => ({ isWindowFocused: () => false }));

const BUFFER_ID = 1759000000000011 as ApiBufferId;
const KEY = storeKeyForBufferId(BUFFER_ID);
const POINTER = '0x11';

function chanSnapshot(modes?: string) {
    return apiBuffer(BUFFER_ID, {
        name: 'irc.gbtest.#chan',
        shortName: '#chan',
        number: 2,
        semanticType: 'channel',
        localVariables: { type: 'channel', plugin: 'irc', server: 'gbtest', channel: '#chan' },
        ...(modes !== undefined ? { modes } : {}),
    });
}

function legacyMessage(content: BufferMessage[]): ProtocolMessage {
    return { id: POINTER, objects: [{ pointer: POINTER, content }] };
}

function legacyRow(overrides: Partial<BufferMessage> = {}): BufferMessage {
    return {
        pointers: [POINTER],
        full_name: 'irc.gbtest.#chan',
        short_name: '#chan',
        title: [],
        hidden: 0,
        number: 2,
        type: 0,
        local_variables: { type: 'channel', plugin: 'irc', server: 'gbtest', channel: '#chan' },
        ...overrides,
    };
}

beforeEach(() => {
    buffers.set({});
});

describe('API transport', () => {
    let reducers: ApiReducers;
    beforeEach(() => {
        reducers = createApiStoreReducers();
    });

    it('stores modes from the initial buffer list', () => {
        reducers.buffers([chanSnapshot('+nt')]);
        expect(get(buffers)[KEY]?.modes).toBe('+nt');
    });

    it('stores an empty modes string as reported, without inventing a value', () => {
        reducers.buffers([chanSnapshot('')]);
        expect(get(buffers)[KEY]?.modes).toBe('');
    });

    it('stores modes from a buffer_opened snapshot', () => {
        reducers.bufferOpened(chanSnapshot('+mt'), undefined, undefined, undefined);
        expect(get(buffers)[KEY]?.modes).toBe('+mt');
    });

    it('updates modes when a buffer_* change event carries a new snapshot', () => {
        reducers.bufferOpened(chanSnapshot('+nt'), undefined, undefined, undefined);
        reducers.bufferUpdated(chanSnapshot('+ntl 50'));
        expect(get(buffers)[KEY]?.modes).toBe('+ntl 50');
    });

    it('clears modes when a later snapshot reports none', () => {
        reducers.bufferOpened(chanSnapshot('+nt'), undefined, undefined, undefined);
        reducers.bufferUpdated(chanSnapshot(''));
        expect(get(buffers)[KEY]?.modes).toBe('');
    });

    it('replaces modes on reconnect snapshots, not just appends', () => {
        reducers.bufferOpened(chanSnapshot('+nt'), undefined, undefined, undefined);
        // A reconnect re-runs the bootstrap with the authoritative list.
        reducers.buffers([chanSnapshot('')]);
        expect(get(buffers)[KEY]?.modes).toBe('');
    });
    it('a buffer id closed and reopened shows the new snapshot modes only', () => {
        reducers.bufferOpened(chanSnapshot('+nt'), undefined, undefined, undefined);
        reducers.bufferClosed(BUFFER_ID);
        // The reopened buffer is a fresh record; it must not inherit "+nt".
        reducers.bufferOpened(chanSnapshot(''), undefined, undefined, undefined);
        expect(get(buffers)[KEY]?.modes).toBe('');
    });

    it('a fresh buffer from a snapshot carrying no modes shows none', () => {
        reducers.buffers([chanSnapshot('')]);
        expect(get(buffers)[KEY]?.modes).toBe('');
    });
});

describe('createBuffer (legacy hdata row)', () => {
    it('carries modes when the hdata row has the field', () => {
        const buffer = createBuffer(legacyRow({ modes: '+nt' }));
        expect(buffer.modes).toBe('+nt');
    });

    it('leaves modes absent when the row has no field (WeeChat < 4.3)', () => {
        const buffer = createBuffer(legacyRow());
        expect('modes' in buffer).toBe(false);
    });

    it('carries an explicit empty string through as the server reported it', () => {
        const buffer = createBuffer(legacyRow({ modes: '' }));
        expect(buffer.modes).toBe('');
    });
});

describe('legacy signal handling', () => {
    beforeEach(() => {
        buffers.set({ [POINTER]: createBuffer(legacyRow()) });
    });

    it('_buffer_modes_changed stores modes on an existing buffer', () => {
        handleBufferModesChanged(legacyMessage([legacyRow({ modes: '+nt' })]));
        expect(get(buffers)[POINTER]?.modes).toBe('+nt');
    });

    it('_buffer_modes_changed with an empty string clears shown modes', () => {
        buffers.set({ [POINTER]: createBuffer(legacyRow({ modes: '+nt' })) });
        handleBufferModesChanged(legacyMessage([legacyRow({ modes: '' })]));
        expect(get(buffers)[POINTER]?.modes).toBe('');
    });

    it('_buffer_modes_changed for an unknown buffer changes nothing', () => {
        handleBufferModesChanged({
            id: 'nope',
            objects: [{ pointer: 'nope', content: [{ ...legacyRow(), pointers: ['0xdead'] }] }],
        });
        expect(Object.keys(get(buffers))).toEqual([POINTER]);
        expect(get(buffers)[POINTER]?.modes).toBeUndefined();
    });

    it('_buffer_modes_changed without a modes field changes nothing', () => {
        handleBufferModesChanged(legacyMessage([legacyRow()]));
        expect(get(buffers)[POINTER]?.modes).toBeUndefined();
    });

    it('_buffer_opened with modes updates an existing buffer through the full blob', () => {
        buffers.set({ [POINTER]: createBuffer(legacyRow({ modes: '+nt' })) });
        handleBufferOpened(legacyMessage([legacyRow({ modes: '+m' })]));
        expect(get(buffers)[POINTER]?.modes).toBe('+m');
    });

    it('a _buffer_info row without modes keeps the modes a signal delivered', () => {
        buffers.set({ [POINTER]: createBuffer(legacyRow({ modes: '+nt' })) });
        handleBufferInfo(legacyMessage([legacyRow()]));
        expect(get(buffers)[POINTER]?.modes).toBe('+nt');
    });

    it('a _buffer_info row with modes replaces the stored value', () => {
        buffers.set({ [POINTER]: createBuffer(legacyRow({ modes: '+nt' })) });
        handleBufferInfo(legacyMessage([legacyRow({ modes: '' })]));
        expect(get(buffers)[POINTER]?.modes).toBe('');
    });
});
