import { beforeEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'gb_input_history';

/** A fresh module, as after a page load, with `stored` left by an earlier one. */
async function load(stored?: unknown) {
    vi.resetModules();
    if (stored !== undefined) localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    const { addToHistory, getHistoryUp, getHistoryDown } = await import('#lib/stores/inputHistory.ts');
    return {
        send: (...lines: string[]) => lines.forEach((line) => addToHistory('1', line)),
        up: (line = '') => getHistoryUp('1', line),
        down: (line = '') => getHistoryDown('1', line),
    };
}

describe('input history', () => {
    beforeEach(() => localStorage.clear());

    it('steps through the sent lines and stops at the oldest one', async () => {
        const { send, up, down } = await load();
        send('one', 'two');
        expect(up()).toBe('two');
        expect(up('two')).toBe('one');
        expect(up('one')).toBe('one');
        expect(down('one')).toBe('two');
        expect(down('two')).toBe('');
    });

    it('shows the last sent line on the first Up and brings the typed text back on Down', async () => {
        const { send, up, down } = await load();
        send('hello');
        expect(up('typed text')).toBe('hello');
        expect(down('hello')).toBe('typed text');
    });

    it('leaves the typed text alone on Up when nothing was sent yet', async () => {
        const { up } = await load();
        expect(up('typed text')).toBe('typed text');
        expect(up('')).toBe('');
    });

    it.each([[[]], [['hello']]])('keeps the text that Down clears, after %j', async (sent) => {
        const { send, up, down } = await load();
        send(...sent);
        expect(down('typed text')).toBe('');
        expect(down('')).toBe('');
        expect(up('')).toBe('typed text');
    });

    it('works with a position past the end, as older versions stored it', async () => {
        const { up } = await load({ 1: { lines: ['hello', 'draft'], pos: 3 } });
        expect(up()).toBe('draft');
    });

    it('keeps the 50 newest lines', async () => {
        const { send, up } = await load();
        send(...Array.from({ length: 60 }, (_, i) => `line ${i}`));
        let oldest = '';
        for (let i = 0; i < 70; i++) oldest = up(oldest);
        expect(oldest).toBe('line 10');
    });
});
