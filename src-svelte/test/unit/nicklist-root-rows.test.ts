// The nicklist must show WeeChat's `root` group (nicks with no group) as bare
// rows above the grouped sections — they were previously dropped entirely.
import { describe, it, expect, afterEach } from 'vitest';
import { flushSync, type Component } from 'svelte';
import Nicklist from '#components/Nicklist.svelte';
import { activeBufferId, buffers, createBuffer } from '#lib/stores/models.ts';
import type { BufferData, Nick, NickGroup } from '#lib/types.ts';
import { mountHarness } from './helpers/mountComponent.ts';

const { render, teardown, unmountLast } = mountHarness();

function nick(name: string): Nick {
    return { prefix: '', visible: '1', name, prefixClasses: [], nameClasses: [], buffer: '1' };
}

function group(name: string, nicks: Nick[]): NickGroup {
    return { name, visible: '1', nicks };
}

function showNicklist(groups: Record<string, Nick[]>) {
    const base: BufferData = createBuffer({
        pointers: ['0x1'],
        full_name: 'irc.gbtest.#glowing-bear',
        short_name: '#glowing-bear',
        title: [],
        hidden: 0,
        number: 1,
        type: 0,
        local_variables: { type: 'channel', irc: 'gbtest', channel: '#glowing-bear' },
    });
    const buf: BufferData = {
        ...base,
        nicklist: Object.fromEntries(
            Object.entries(groups).map(([name, nicks]) => [name, group(name, nicks)]),
        ),
    };
    activeBufferId.set(buf.id);
    buffers.set({ [buf.id]: buf });
    flushSync();
}

function shownNicks(target: HTMLElement): (string | undefined)[] {
    return [...target.querySelectorAll('[data-testid="nick-item"] .nick-name')].map((el) => el.textContent?.trim());
}

function search(target: HTMLElement, query: string): (string | undefined)[] {
    const input = target.querySelector('[data-testid="nicklist-search"]') as HTMLInputElement;
    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    return shownNicks(target);
}

afterEach(async () => {
    await teardown();
    activeBufferId.set('');
    buffers.set({});
});

describe('nicklist root rows', () => {
    it('renders root-group nicks as bare rows before the grouped sections', () => {
        showNicklist({
            root: [nick('alice'), nick('bob')],
            'irc.gbtest.#glowing-bear': [nick('carol')],
        });
        const target = render(Nicklist, { forceShow: true });

        const names = [...target.querySelectorAll('[data-testid="nick-item"]')].map(
            (el) => el.querySelector('.nick-name')?.textContent?.trim(),
        );
        expect(names).toEqual(['alice', 'bob', 'carol']);

        // Root rows have no section box; only the one grouped section has one.
        expect(target.querySelectorAll('.nick-group')).toHaveLength(1);
    });

    it('shows the nicklist for a buffer whose only nicks are ungrouped', () => {
        showNicklist({ root: [nick('alice')] });
        const target = render(Nicklist, { forceShow: true });

        expect(target.querySelectorAll('[data-testid="nick-item"]')).toHaveLength(1);
        expect(target.querySelectorAll('.nick-group')).toHaveLength(0);
    });

    it('keeps a buffer without a root group unchanged', () => {
        showNicklist({ 'irc.gbtest.#glowing-bear': [nick('carol')] });
        const target = render(Nicklist, { forceShow: true });

        expect(target.querySelectorAll('[data-testid="nick-item"]')).toHaveLength(1);
        expect(target.querySelectorAll('.nick-group')).toHaveLength(1);
    });
});

describe('nicklist search', () => {
    const channel = {
        root: [nick('albert'), nick('zoe')],
        '000|o': [nick('alice'), nick('bob')],
        '999|...': [nick('mallory'), nick('zed')],
    };

    it('shows only the matching nicks of each group', () => {
        showNicklist(channel);
        const target = render(Nicklist, { forceShow: true });

        expect(search(target, 'AL')).toEqual(['albert', 'alice', 'mallory']);
    });

    it('does not match the names of the groups, which are not on screen', () => {
        showNicklist(channel);
        const target = render(Nicklist, { forceShow: true });

        // "o" is in "000|o" too, and that must not bring alice back.
        expect(search(target, 'o')).toEqual(['zoe', 'bob', 'mallory']);
        expect(search(target, '|')).toEqual([]);
    });

    it('leaves no divider of a group without a match', () => {
        showNicklist(channel);
        const target = render(Nicklist, { forceShow: true });

        search(target, 'bob');
        expect(target.querySelectorAll('.nick-group')).toHaveLength(1);
    });

    it('shows everyone again when the search is cleared', () => {
        showNicklist(channel);
        const target = render(Nicklist, { forceShow: true });

        search(target, 'bob');
        expect(search(target, '')).toEqual(['albert', 'zoe', 'alice', 'bob', 'mallory', 'zed']);
    });
});
