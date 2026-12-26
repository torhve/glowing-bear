/**
 * Selecting the conversation that is already open.
 *
 * A second click on its row, a click on its notification and `/query` to the open
 * chat all end in `setActiveBuffer` with the id that is active already. Nothing is
 * left then, so the buffer has to stay the active one. Both transports read that
 * flag when a buffer closes: without it they pick no other conversation and the
 * reader ends up with an empty buffer list.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import {
    activeBufferId, buffers, createBuffer, currentBuffer, previousBufferId, setActiveBuffer,
} from '#lib/stores/models.ts';
import { handleEvent } from '#lib/stores/handlers.ts';
import { createApiStoreReducers } from '#lib/api/api-store-reducers.ts';
import type { ApiBufferId } from '#lib/api/api-ids.ts';
import type { ProtocolMessage } from '#lib/types.ts';

const STAYS = '1001';
const CLOSES = '1002';

const channel = (id: string, name: string, number: number) => createBuffer({
    pointers: [id], full_name: `irc.gbtest.${name}`, short_name: name, number,
    local_variables: { type: 'channel' },
});

const transports: [string, () => void][] = [
    ['legacy', () => handleEvent({
        id: '_buffer_closing', objects: [{ content: [{ pointers: [CLOSES] }] }],
    } as unknown as ProtocolMessage)],
    ['api', () => createApiStoreReducers().bufferClosed(Number(CLOSES) as ApiBufferId)],
];

beforeEach(() => {
    activeBufferId.set('');
    previousBufferId.set('');
    buffers.set({ [STAYS]: channel(STAYS, '#stays', 1), [CLOSES]: channel(CLOSES, '#closes', 2) });
    setActiveBuffer(STAYS);
    setActiveBuffer(CLOSES);
    setActiveBuffer(CLOSES);
});

describe('selecting the open buffer again', () => {
    it('keeps it the active one', () => {
        expect(get(buffers)[CLOSES]!.active).toBe(true);
        expect(get(buffers)[STAYS]!.active).toBe(false);
    });

    it('keeps the way back to the previous one', () => {
        expect(get(previousBufferId)).toBe(STAYS);
    });

    it.each(transports)('closing it opens another one (%s)', (_name, close) => {
        close();

        expect(get(buffers)[CLOSES]).toBeUndefined();
        expect(get(activeBufferId)).toBe(STAYS);
        expect(get(currentBuffer)?.id).toBe(STAYS);
    });
});
