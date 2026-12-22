import { writable, get } from 'svelte/store';
import { parseJSON, readString, writeJSON } from '#lib/storage.ts';

// Max entries per buffer's input history to prevent unbounded growth.
const maxHistoryEntries = 50;
const STORAGE_KEY = 'gb_input_history';

/**
 * Trims history lines to maxHistoryEntries, adjusting position index
 * to keep cursor within valid bounds after truncation.
 */
function trimHistory(lines: string[], pos: number): { lines: string[]; pos: number } {
    if (lines.length <= maxHistoryEntries) return { lines, pos };
    const removed = lines.length - maxHistoryEntries;
    const trimmed = lines.slice(removed);
    let newPos = pos - removed;
    if (newPos < 0) newPos = 0;
    if (newPos > trimmed.length) newPos = trimmed.length;
    return { lines: trimmed, pos: newPos };
}

interface BufferHistory {
    lines: string[];
    pos: number;
}

const history = writable<Record<string, BufferHistory>>({});

// Load persisted history from localStorage on module init
const savedHistory = readString(STORAGE_KEY);
if (savedHistory !== null) {
    // Corrupt data is ignored rather than logged: an empty history is the
    // correct answer either way, and this runs at import time.
    const parsed = parseJSON<Record<string, BufferHistory>>(savedHistory);
    if (parsed !== undefined) history.set(parsed);
}

// Persist every state mutation to localStorage
history.subscribe(state => {
    writeJSON(STORAGE_KEY, state);
});

export function addToHistory(bufferId: string, line: string) {
    const current = get(history);
    const bufHistory = current[bufferId] || { lines: [], pos: 0 };

    bufHistory.lines.push(line);
    bufHistory.pos = bufHistory.lines.length;
    const trimmed = trimHistory(bufHistory.lines, bufHistory.pos);

    history.set({ ...current, [bufferId]: trimmed });
}

// The history of a buffer, empty when nothing was sent there yet. A stored
// position can lie past the end, older versions saved it that way.
function historyOf(bufferId: string): BufferHistory {
    const { lines, pos } = get(history)[bufferId] ?? { lines: [], pos: 0 };
    return { lines, pos: Math.min(pos, lines.length) };
}

function moveTo(bufferId: string, lines: string[], pos: number): string {
    const trimmed = trimHistory(lines, pos);
    history.update((all) => ({ ...all, [bufferId]: trimmed }));
    return trimmed.lines[trimmed.pos] ?? '';
}

export function getHistoryUp(bufferId: string, currentLine: string): string {
    const { lines, pos } = historyOf(bufferId);
    if (pos === 0) return currentLine;

    // Keep what the user typed as the newest entry, so that Down brings it back.
    const typed = pos === lines.length && currentLine !== '';
    return moveTo(bufferId, typed ? [...lines, currentLine] : lines, pos - 1);
}

export function getHistoryDown(bufferId: string, currentLine: string): string {
    const { lines, pos } = historyOf(bufferId);
    if (pos < lines.length) return moveTo(bufferId, lines, pos + 1);

    // Below the newest entry the input is cleared, but what was in it is kept.
    if (currentLine === '') return '';
    return moveTo(bufferId, [...lines, currentLine], lines.length + 1);
}
