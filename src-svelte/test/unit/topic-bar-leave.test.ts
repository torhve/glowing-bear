// What the X in the topic bar does with each kind of buffer.
//
// WeeChat can leave a channel and disconnect from a server when their buffer closes,
// so these two ask first. A private chat only closes, and WeeChat refuses to close
// its own main buffer, which is why it gets no X at all.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import TopicBar from '#components/TopicBar.svelte';
import { activeBufferId, buffers, createBuffer } from '#lib/stores/models.ts';
import { closeBufferOnWeeChat } from '#lib/stores/connectionManager.ts';
import { setConnectionStatus } from '#lib/stores/connectionStore.ts';
import { captureRetainedState, releaseRetainedSnapshot } from '#lib/stores/retainedChat.ts';
import { clearActiveConnectionProfile, setActiveConnectionProfile } from '#lib/connectionProfile.ts';
import { mountHarness } from './helpers/mountComponent.ts';

vi.mock('#lib/stores/connectionManager.ts', () => ({
    closeBufferOnWeeChat: vi.fn(),
    pinBuffer: vi.fn(),
    unpinBuffer: vi.fn(),
}));

const { render, teardown } = mountHarness();

function open(fullName: string, shortName: string, localVariables: Record<string, string>): HTMLElement {
    buffers.set({
        b1: createBuffer({
            pointers: ['b1'], full_name: fullName, short_name: shortName, number: 1,
            local_variables: localVariables,
        }),
    });
    activeBufferId.set('b1');
    const target = render(TopicBar, {});
    flushSync();
    return target;
}

const channel = () =>
    open('irc.gbtest.#chan', '#chan', { type: 'channel', plugin: 'irc', server: 'gbtest', channel: '#chan' });

const button = (target: HTMLElement, testid: string) =>
    target.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!;

const text = (target: HTMLElement) =>
    target.querySelector('[data-testid="leave-dialog"]')!.textContent!.replace(/\s+/g, ' ').trim();

beforeEach(() => vi.mocked(closeBufferOnWeeChat).mockClear());

afterEach(async () => {
    await teardown();
    vi.restoreAllMocks();
    releaseRetainedSnapshot('explicit-leave');
    clearActiveConnectionProfile();
    setConnectionStatus('disconnected');
    activeBufferId.set('');
    buffers.set({});
});

// The chat stays readable after the connection dropped, from the copy kept for that.
function loseConnection(): void {
    setActiveConnectionProfile('relay.example', 443, undefined, true);
    expect(captureRetainedState(1).captured).toBe(true);
    setConnectionStatus('reconnecting');
}

describe('a channel', () => {
    it('says that the X leaves it, and leaves only after the answer', () => {
        const target = channel();
        const close = button(target, 'close-buffer');
        expect(close.title).toBe('Leave #chan');
        expect(close.getAttribute('aria-label')).toBe('Leave #chan');

        close.click();
        flushSync();
        expect(closeBufferOnWeeChat).not.toHaveBeenCalled();
        expect(text(target)).toContain('Leave #chan?');

        button(target, 'leave-dialog-leave').click();
        expect(closeBufferOnWeeChat).toHaveBeenCalledExactlyOnceWith('b1');
    });

    it('has the explanation read out together with the question', () => {
        const target = channel();
        button(target, 'close-buffer').click();
        flushSync();

        const dialog = target.querySelector('[data-testid="leave-dialog"]')!;
        const description = target.querySelector(`#${dialog.getAttribute('aria-describedby')}`)!;
        expect(description.textContent).toContain('You will leave the channel');
    });

    it.each(['leave-dialog-stay', 'leave-dialog-close'])('stays open after %s', (testid) => {
        const target = channel();
        button(target, 'close-buffer').click();
        flushSync();
        button(target, testid).click();

        expect(closeBufferOnWeeChat).not.toHaveBeenCalled();
    });

    it.each([
        ['the channel is gone', () => buffers.set({})],
        ['the connection is lost', loseConnection],
    ])('takes the question back when %s', (_, lose) => {
        const target = channel();
        button(target, 'close-buffer').click();
        flushSync();
        const hide = vi.spyOn(HTMLElement.prototype, 'hidePopover');
        lose();
        flushSync();

        expect(hide.mock.contexts).toEqual([target.querySelector('[data-testid="leave-dialog"]')]);
    });

    it('keeps the question when another buffer opens under it', () => {
        const target = channel();
        button(target, 'close-buffer').click();
        flushSync();
        const hide = vi.spyOn(HTMLElement.prototype, 'hidePopover');
        buffers.update((all) => ({
            ...all,
            b2: createBuffer({
                pointers: ['b2'], full_name: 'irc.gbtest.#other', short_name: '#other', number: 2,
                local_variables: { type: 'channel', plugin: 'irc', server: 'gbtest', channel: '#other' },
            }),
        }));
        activeBufferId.set('b2');
        flushSync();
        expect(hide).not.toHaveBeenCalled();
        expect(text(target)).toContain('Leave #chan?');

        button(target, 'leave-dialog-leave').click();
        expect(closeBufferOnWeeChat).toHaveBeenCalledExactlyOnceWith('b1');
    });

    it('sends nothing when the buffer went away under the question', () => {
        const target = channel();
        button(target, 'close-buffer').click();
        flushSync();
        buffers.set({});
        flushSync();
        button(target, 'leave-dialog-leave').click();

        expect(closeBufferOnWeeChat).not.toHaveBeenCalled();
    });
});

it('asks before disconnecting from a server', () => {
    const target = open('irc.server.gbtest', 'gbtest', { type: 'server', plugin: 'irc', server: 'gbtest', channel: 'gbtest' });
    expect(button(target, 'close-buffer').title).toBe('Disconnect from gbtest');

    button(target, 'close-buffer').click();
    flushSync();
    expect(closeBufferOnWeeChat).not.toHaveBeenCalled();
    expect(text(target)).toContain('Disconnect from gbtest?');
    expect(text(target)).toContain('all its channels and chats');

    button(target, 'leave-dialog-leave').click();
    expect(closeBufferOnWeeChat).toHaveBeenCalledExactlyOnceWith('b1');
});

// wee-slack leaves the channel when its buffer closes, weechat-matrix does not. The
// question has to be true for both, and /join and /connect belong to IRC.
it.each([
    ['channel', 'You may leave the channel too'],
    ['server', 'You may disconnect from it too'],
])('promises less about a %s of another plugin', (type, explanation) => {
    const target = open('python.example.room', 'room', { type, plugin: 'python', server: 'example', channel: 'room' });
    expect(button(target, 'close-buffer').title).toBe('Close buffer');

    button(target, 'close-buffer').click();
    flushSync();
    expect(closeBufferOnWeeChat).not.toHaveBeenCalled();
    expect(text(target)).toContain('Close room?');
    expect(text(target)).toContain(explanation);
    expect(text(target)).not.toContain('come back with');
    expect(button(target, 'leave-dialog-leave').textContent!.trim()).toBe('Close');

    button(target, 'leave-dialog-leave').click();
    expect(closeBufferOnWeeChat).toHaveBeenCalledExactlyOnceWith('b1');
});

it('closes a private chat at once', () => {
    const target = open('irc.gbtest.alice', 'alice', { type: 'private', plugin: 'irc', server: 'gbtest', channel: 'alice' });
    expect(button(target, 'close-buffer').title).toBe('Close the chat with alice');

    button(target, 'close-buffer').click();
    expect(closeBufferOnWeeChat).toHaveBeenCalledExactlyOnceWith('b1');
});

it('offers no X on the main buffer of WeeChat', () => {
    const target = open('core.weechat', 'weechat', { plugin: 'core', name: 'weechat' });

    expect(button(target, 'pin-buffer')).not.toBeNull();
    expect(button(target, 'close-buffer')).toBeNull();
});
