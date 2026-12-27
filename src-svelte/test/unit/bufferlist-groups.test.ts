/**
 * The groups of the buffer list.
 *
 * Pinned buffers are sorted before all others, whatever their server is. Grouped by
 * server they used to stay in the group of their server, so one pinned buffer pulled
 * the whole server above the others and nothing in the list said why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import BufferList from '#components/BufferList.svelte';
import { activeBufferId, buffers, createBuffer } from '#lib/stores/models.ts';
import { settings, updateSettings } from '#lib/stores/settings.ts';
import type { BufferData } from '#lib/types.ts';

vi.mock('#lib/stores/connectionManager.ts', () => ({ switchBuffer: vi.fn() }));

const components: Record<string, unknown>[] = [];
const initial = { ...get(settings) };

function channel(number: number, server: string, name: string, pinned = false): BufferData {
    return createBuffer({
        pointers: [`0x${number}`],
        full_name: `irc.${server}.${name}`,
        short_name: name,
        number,
        local_variables: { plugin: 'irc', server, type: 'channel', ...(pinned ? { pinned: 'true' } : {}) },
    });
}

/** What the list shows, one entry per group: its label and the names under it. */
function groups(target: HTMLElement) {
    return [...target.querySelectorAll('.buffer-group')].map((group) => [
        // The Pinned header is a pin icon, named for screen readers instead of text.
        group.querySelector('.buffer-group-label')?.getAttribute('aria-label')
            ?? group.querySelector('.buffer-group-label')?.textContent ?? null,
        [...group.querySelectorAll('.buffer-name')].map((el) => el.textContent?.trim()),
    ]);
}

/** The rows of the Pinned group, each with the server it names beside it. */
function pinnedRows(target: HTMLElement) {
    return [...target.querySelector('.buffer-group')!.querySelectorAll('[data-testid="buffer-item"]')].map((row) => [
        row.querySelector('.buffer-name')?.textContent?.trim(),
        row.querySelector('[data-testid="buffer-server"]')?.textContent?.trim() ?? null,
    ]);
}

function render(rows: BufferData[]) {
    buffers.set(Object.fromEntries(rows.map((row) => [row.id, row])));
    activeBufferId.set(rows[0]!.id);
    const target = document.createElement('div');
    document.body.appendChild(target);
    components.push(mount(BufferList, { target, props: {} }));
    flushSync();
    return target;
}

beforeEach(() => updateSettings({ orderbyserver: true, onlyUnread: false }));

afterEach(async () => {
    for (const component of components.splice(0)) await unmount(component);
    document.body.replaceChildren();
    buffers.set({});
    activeBufferId.set('');
    updateSettings(initial);
});

describe('the groups of the buffer list', () => {
    it('a pinned buffer leaves its server for a group at the top', () => {
        const target = render([
            channel(1, 'alpha', '#one'),
            channel(2, 'alpha', '#two'),
            channel(3, 'beta', '#three'),
            channel(4, 'beta', '#four', true),
        ]);

        expect(groups(target)).toEqual([
            ['Pinned', ['four']],
            ['alpha', ['one', 'two']],
            ['beta', ['three']],
        ]);
        expect(target.querySelectorAll('[data-testid="buffer-pin"]')).toHaveLength(1);
    });

    it('pinned buffers of one name say their server', () => {
        const target = render([
            channel(1, 'alpha', '#support', true),
            channel(2, 'beta', '#support', true),
            channel(3, 'beta', '#linux', true),
        ]);

        expect(pinnedRows(target)).toEqual([['support', 'alpha'], ['support', 'beta'], ['linux', null]]);
    });

    it('so does one whose namesake is not pinned, and the namesake has the label of its group', () => {
        const target = render([channel(1, 'alpha', '#support', true), channel(2, 'beta', '#support')]);

        expect(pinnedRows(target)).toEqual([['support', 'alpha']]);
        expect(groups(target)).toEqual([['Pinned', ['support']], ['beta', ['support']]]);
        expect(target.querySelectorAll('[data-testid="buffer-server"]')).toHaveLength(1);
    });

    it('two buffers of one name on one server have nothing to add', () => {
        const target = render([channel(1, 'alpha', '#support', true), channel(2, 'alpha', 'support', true)]);

        expect(pinnedRows(target)).toEqual([['support', null], ['support', null]]);
    });

    it('without a pinned buffer there is no such group', () => {
        const target = render([channel(1, 'alpha', '#one'), channel(2, 'beta', '#two')]);

        expect(groups(target)).toEqual([['alpha', ['one']], ['beta', ['two']]]);
        expect(target.querySelector('[data-testid="buffer-pin"]')).toBeNull();
    });

    it('the flat list has no labels, so only the mark says what is pinned', () => {
        updateSettings({ orderbyserver: false });
        const target = render([channel(1, 'alpha', '#one'), channel(2, 'beta', '#two', true)]);

        expect(groups(target)).toEqual([[null, ['two', 'one']]]);
        const marked = target.querySelector('[data-testid="buffer-pin"]')?.closest('[data-testid="buffer-item"]');
        expect(marked?.querySelector('.buffer-name')?.textContent?.trim()).toBe('two');
    });
});
