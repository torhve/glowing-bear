// The topic-bar modes badge.
//
// The badge shows the raw string WeeChat reported on the buffer, and only for
// IRC channel buffers: a core or exec buffer carries `modes` too ("" on the
// live relay), and a non-IRC buffer must never show a badge even if the field
// somehow held text. Absent and "" render no badge — "unknown" and "the server
// says none" look the same on purpose.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import ChatView from '#components/ChatView.svelte';
import { activeBufferId, buffers, createBuffer } from '#lib/stores/models.ts';
import { updateSettings } from '#lib/stores/settings.ts';
import type { BufferData } from '#lib/types.ts';
import { mountHarness } from './helpers/mountComponent.ts';

vi.mock('#lib/stores/connectionManager.ts', () => ({
    fetchMoreLines: vi.fn(),
    closeBufferOnWeeChat: vi.fn(),
    pinBuffer: vi.fn(),
    unpinBuffer: vi.fn(),
}));

const { render, teardown } = mountHarness();

function chanBuffer(id: string, modes?: string): BufferData {
    return createBuffer({
        pointers: [id],
        full_name: `irc.gbtest.${id}`,
        short_name: id,
        number: 2,
        local_variables: { type: 'channel', plugin: 'irc', server: 'gbtest', channel: id },
        ...(modes !== undefined ? { modes } : {}),
    });
}

function show(buffer: BufferData): HTMLElement {
    activeBufferId.set(buffer.id);
    buffers.set({ [buffer.id]: buffer });
    const target = render(ChatView, {});
    flushSync();
    return target;
}

beforeEach(() => {
    updateSettings({ noembed: true });
});

afterEach(async () => {
    await teardown();
    activeBufferId.set('');
    buffers.set({});
});

it('shows the raw modes string for an IRC channel with modes', () => {
    const target = show(chanBuffer('#chan', '+nt'));
    const badge = target.querySelector('[data-testid="topic-bar-modes"]');
    expect(badge?.textContent).toBe('+nt');
    expect(badge?.getAttribute('title')).toBe('+nt');
});

it('shows modes with arguments as reported', () => {
    const target = show(chanBuffer('#chan', '+ntl 50'));
    expect(target.querySelector('[data-testid="topic-bar-modes"]')?.textContent).toBe('+ntl 50');
});

it('renders no badge when modes are unknown', () => {
    const target = show(chanBuffer('#chan'));
    expect(target.querySelector('[data-testid="topic-bar-modes"]')).toBeNull();
});

it('renders no badge when the server reports no modes', () => {
    const target = show(chanBuffer('#chan', ''));
    expect(target.querySelector('[data-testid="topic-bar-modes"]')).toBeNull();
});

it('renders no badge for a non-IRC buffer even if modes hold text', () => {
    const buffer = chanBuffer('#chan', '+nt');
    activeBufferId.set(buffer.id);
    buffers.set({
        [buffer.id]: { ...buffer, plugin: 'core', type: 'other', modes: '+nt' },
    });
    const target = render(ChatView, {});
    flushSync();
    expect(target.querySelector('[data-testid="topic-bar-modes"]')).toBeNull();
});
