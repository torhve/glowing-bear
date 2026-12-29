import { writable, get, derived } from "svelte/store";

export const activeBufferChanged = writable(0);
import { recordLastBuffer } from "#lib/stores/bufferResume.ts";
import { settings } from "#lib/stores/settings.ts";
import { clamp } from "#lib/num.ts";
import { weechatLineId } from "#lib/lineIdentity.ts";
import type {
    BufferData,
    BufferLine,
    BufferPresentation,
    BufferType,
    Nick,
    NickGroup,
    PendingQuery,
    RichTextPart,
} from "#lib/types.ts";
import { rawText2Rich, parseWeechatNickColor, terminalColorTone } from "#lib/weechat-colors.ts";
import { DEBUG_BUFFERS } from "#lib/debug.ts";
import { PENDING_NOTIFICATION_BUFFER_KEY, readString, remove } from "#lib/storage.ts";


// ---- Utility: parse rich text (delegates to the standalone color parser) ----
function buildClasses(part: {
  fgColor: { type: string; name: string };
  bgColor: { type: string; name: string };
  attrs: { name: string | null; override: Record<string, boolean> };
}): string[] {
    const classes: string[] = [];
    const prefixFg =
      part.fgColor.type === "option"
          ? "cof-"
          : part.fgColor.type === "weechat"
              ? "cwf-"
              : "cef-";
    const prefixBg =
      part.bgColor.type === "option"
          ? "cob-"
          : part.bgColor.type === "weechat"
              ? "cwb-"
              : "ceb-";
    classes.push(prefixFg + part.fgColor.name);
    classes.push(prefixBg + part.bgColor.name);
    const tone = part.bgColor.type === "ext" ? terminalColorTone(part.bgColor.name) : null;
    if (tone) {
        classes.push("on-" + tone);
    }
    if (part.attrs.name) {
        classes.push("coa-" + part.attrs.name);
    }
    for (const attr in part.attrs.override) {
        if (part.attrs.override[attr]) {
            classes.push("a-" + attr);
        } else {
            classes.push("a-no-" + attr);
        }
    }
    return classes;
}

export function parseRichText(text: string | undefined | null): RichTextPart[] {
    if (!text) {
        return [
            {
                text: text || "",
                fgColor: { type: "option", name: "default" },
                bgColor: { type: "option", name: "default" },
                attrs: { name: null, override: {} },
            },
        ];
    }
    const rawParts = rawText2Rich(text);
    return rawParts.map((p) => ({
        text: p.text,
        fgColor: p.fgColor,
        bgColor: p.bgColor,
        attrs: p.attrs,
        classes: buildClasses(p),
    }));
}

/**
 * Calculate effective unread count for a buffer without double-counting.
 * handleBufferLineAdded increments both WeeChat counts (unread/notification)
 * AND localUnread for inactive buffers, so we must avoid summing all three.
 * Returns the maximum of (weechat counts + excess local unreads) vs just local.
 */
export function getEffectiveUnread(buffer: BufferPresentation): number {
    const weechatUnread = (buffer.unread || 0) + (buffer.notification || 0);
    const localUnread = buffer.localUnread || 0;
    return Math.max(
        weechatUnread + Math.max(0, localUnread - weechatUnread),
        localUnread,
    );
}

/**
 * WeeChat's relay plugin re-renders its own status buffers (relay.list) whenever a
 * relay client connects or disconnects, and drops them into the hotlist while doing
 * so (relay_buffer_refresh). That is bookkeeping, not unread activity, so these
 * buffers must never carry unread/notification state in Glowing Bear. The relay
 * plugin only ever creates relay.list and relay.raw, so matching its plugin is the
 * same criterion WeeChat applies internally (relay_buffer_is_relay); the type check
 * is a fallback for buffers that report a relay type without the plugin variable.
 */
export function isRelayStatusBuffer(buffer: BufferPresentation): boolean {
    return buffer.plugin === 'relay' || buffer.type === 'relay';
}

/**
 * Whether a buffer earns a sidebar row while `onlyUnread` is on: unread activity,
 * the conversation the reader is in, or a pin.
 *
 * `activeId` is a parameter, not a store read, because the sidebar renders two
 * views with two different answers to "which conversation is this?" — the live
 * selection, and the retained view's own selection. One rule, two inputs.
 */
export function sidebarRowQualifies(buffer: BufferPresentation, activeId: string): boolean {
    return getEffectiveUnread(buffer) > 0 || buffer.id === activeId || buffer.pinned;
}

/** Classify display lines independently from notification eligibility. */
export function isUserMessageLine(line: BufferLine): boolean {
    if (line.isDateSeparator) return false;
    if (line.isUserMessage !== undefined) return line.isUserMessage;
    const tags = line.tags || [];
    if (tags.some((tag) => ['irc_privmsg', 'irc_action', 'irc_notice'].includes(tag))) return true;
    if (tags.some((tag) => ['notify_message', 'notify_private', 'notify_highlight'].includes(tag))) return true;
    if (tags.includes('notify_none')) return false;
    // Non-IRC conversational buffers can contain real messages without IRC tags.
    if (!tags.some((tag) => tag.startsWith('irc_'))) return (line.notifyLevel ?? 1) > 0;
    return false;
}

/** Infer the last read row from an initial hotlist count when no saved boundary exists. */
function inferReadBoundaryFromHotlist(buffer: BufferData, unreadCount: number): number | null {
    // No lines means nothing to anchor: stay unknown until history loads, because
    // a boundary pinned before the first line would make every later line unread.
    if (buffer.lines.length === 0) return null;
    if (unreadCount <= 0) return buffer.lines.length - 1;

    let remaining = unreadCount;
    for (let index = buffer.lines.length - 1; index >= 0; index--) {
        const line = buffer.lines[index]!;
        const hotlistEligible = (line.notifyLevel ?? (isUserMessageLine(line) ? 1 : 0)) > 0;
        if (!hotlistEligible) continue;
        remaining--;
        if (remaining !== 0) continue;

        // Include status/date rows immediately preceding the oldest counted message.
        let boundary = index - 1;
        while (boundary >= 0 && !isUserMessageLine(buffer.lines[boundary]!)) boundary--;
        return boundary;
    }

    // Insufficient history cannot establish where the unread region starts.
    return null;
}

/** Find a unique line anchor; duplicate legacy fallback IDs are ambiguous. */
function findUniqueLineIndex(lines: BufferLine[], lineId: string): number | null {
    let found = -1;
    let matches = 0;
    lines.forEach((line, index) => {
        if (line.lineId === lineId) {
            found = index;
            matches++;
        }
    });
    return matches === 1 ? found : matches === 0 ? -1 : null;
}

/**
 * Re-anchor a read boundary onto the row it was pinned to, after the lines above
 * that row were removed.
 *
 * Three answers, in the order findUniqueLineIndex gives them: the anchor row was
 * found once -> the boundary moves to it; the anchor row is gone -> -1, which is
 * above every retained line, because the rows that were older than the last-read
 * row are exactly the ones a trim removes; the anchor row is claimed by two rows
 * -> no trustworthy position, so the boundary becomes unknown.
 *
 * The history re-anchor in handlers.ts deliberately does not use this. There the
 * anchor's absence proves nothing: a freshly loaded page of history may simply
 * not reach far enough back to contain it, and guessing -1 would mark a buffer
 * read at a position the server never confirmed.
 */
function setReadBoundaryFromAnchorId(buffer: BufferData, lineId: string): void {
    const index = findUniqueLineIndex(buffer.lines, lineId);
    if (index === null) {
        setReadBoundaryUnknown(buffer);
        return;
    }
    setReadBoundary(buffer, index);
}

/** Return the current boundary index, or null when reconnect made it uncertain. */
export function getReadBoundaryIndex(buffer: BufferData): number | null {
    if (buffer.readBoundaryKnown === false) return null;
    if (buffer.readBoundaryId === null) return -1;
    if (buffer.readBoundaryId !== undefined) {
        const index = findUniqueLineIndex(buffer.lines, buffer.readBoundaryId);
        if (index !== null && index >= 0) return index;
        return buffer.lines.length === 0 ? -1 : null;
    }
    // Compatibility for test fixtures and state written before line identities existed.
    return buffer.lastSeen >= 0
        ? Math.min(buffer.lastSeen, buffer.lines.length - 1)
        : null;
}

/** Set a known read boundary without using a synthetic date row as an anchor. */
export function setReadBoundary(buffer: BufferData, index: number): void {
    // An empty buffer has nothing to anchor to. Pinning a boundary before its
    // first line would make every line that later loads — history paging or
    // replayed lines — count as unread, so an empty buffer stays unknown.
    if (buffer.lines.length === 0) {
        setReadBoundaryUnknown(buffer);
        return;
    }
    const clamped = clamp(index, -1, buffer.lines.length - 1);
    const boundaryLineId = clamped >= 0 ? buffer.lines[clamped]?.lineId : undefined;
    if (boundaryLineId !== undefined && findUniqueLineIndex(buffer.lines, boundaryLineId) === null) {
        setReadBoundaryUnknown(buffer);
        return;
    }
    buffer.readBoundaryKnown = true;
    buffer.readBoundaryId = clamped >= 0 ? boundaryLineId : null;
    buffer.lastSeen = clamped;
    buffer.pendingReadBoundaryUnread = 0;
}

/** Mark a buffer as having no trustworthy positional boundary after replacement. */
export function setReadBoundaryUnknown(buffer: BufferData): void {
    buffer.readBoundaryKnown = false;
    buffer.readBoundaryId = null;
    buffer.lastSeen = -1;
}

/** Retry a deferred hotlist boundary once enough history is available. */
export function resolvePendingReadBoundary(buffer: BufferData): boolean {
    const pendingUnread = buffer.pendingReadBoundaryUnread || 0;
    if (pendingUnread <= 0) return false;
    const inferredBoundary = inferReadBoundaryFromHotlist(buffer, pendingUnread);
    if (inferredBoundary === null) return false;
    setReadBoundary(buffer, inferredBoundary);
    return buffer.readBoundaryKnown !== false;
}

/**
 * Drop the oldest lines past a buffer's cap, re-anchoring what the trim moved.
 *
 * This was written twice, byte for byte: a private copy in the legacy line
 * handler and an exported copy in the API reducers. Both transports already
 * take their read-boundary primitives from here, so this is where the one copy
 * belongs. `buffer-line-trim.test.ts` pins what a trim owes the counters.
 *
 * - `localUnread` counts the newest lines and a trim removes the oldest, so the
 *   compensation only bites when the removed prefix reaches the unread tail.
 * - The read boundary survives as an anchor line id where it can: an id still
 *   inside the retained window re-anchors exactly, and only a buffer with no
 *   anchor falls back to shifting the index by the number of rows removed.
 * - `allLinesFetched` is cleared because the retained window is no longer the
 *   whole buffer.
 */
export function trimBufferLines(buffer: BufferData, limit: number): void {
    if (buffer.lines.length <= limit) return;
    const linesToRemove = buffer.lines.length - limit;
    // Adjust localUnread for removed lines — it tracks real-time messages
    // received while this buffer was inactive.
    if (buffer.localUnread > 0) {
        const unreadStartIndex = Math.max(0, buffer.lines.length - buffer.localUnread);
        const overlap = Math.max(0, Math.min(linesToRemove, unreadStartIndex));
        buffer.localUnread = Math.max(0, buffer.localUnread - overlap);
    }
    const boundaryId = buffer.readBoundaryId;
    const wasKnown = buffer.readBoundaryKnown !== false;
    const oldLastSeen = buffer.lastSeen;
    buffer.lines.splice(0, linesToRemove);
    if (wasKnown) {
        if (boundaryId === null) {
            setReadBoundary(buffer, -1);
        } else if (boundaryId !== undefined) {
            setReadBoundaryFromAnchorId(buffer, boundaryId);
        } else {
            setReadBoundary(buffer, oldLastSeen - linesToRemove);
        }
    }
    buffer.allLinesFetched = false;
}

/**
 * Index of WeeChat's own read marker among the retained lines, or null when the
 * transport never reported one, reported none (-1), or the marked line is not
 * in the retained window.
 */
function findServerReadBoundaryIndex(buffer: BufferData): number | null {
    const marker = buffer.serverReadLineId;
    if (marker === undefined || marker < 0) return null;
    const index = findUniqueLineIndex(buffer.lines, weechatLineId(marker));
    return index !== null && index >= 0 ? index : null;
}

/** Anchor the boundary to WeeChat's marker when the retained history contains it. */
function reanchorReadBoundaryFromServer(buffer: BufferData): boolean {
    const index = findServerReadBoundaryIndex(buffer);
    if (index === null) return false;
    setReadBoundary(buffer, index);
    return true;
}

/**
 * Resolve an unresolved boundary once the buffer actually has lines.
 *
 * Priority: WeeChat's own marker (exact), then the hotlist count, and finally
 * "the retained history is read" — a buffer with no hotlist entry is read as far
 * as WeeChat is concerned, and leaving its boundary unresolved would make the
 * chat view count every retained line as new.
 *
 * The count-based half is skipped while the sync phase is open: until this
 * connection's hotlist baseline has been applied, a zero count is not yet
 * evidence of "read", and establishing the boundary then would lock out the real
 * counts that arrive moments later (the hotlist reducer only defers a boundary
 * that is still unresolved).
 */
export function resolveReadBoundaryAfterHistory(buffer: BufferData): boolean {
    // Tri-state: true is established, false is explicitly uncertain, undefined is
    // "never established". Only an established boundary is left alone.
    if (buffer.readBoundaryKnown === true) return false;
    if (reanchorReadBoundaryFromServer(buffer)) return true;
    if (isSyncing()) return false;
    const index = inferReadBoundaryFromHotlist(
        buffer,
        Math.max(buffer.pendingReadBoundaryUnread || 0, getEffectiveUnread(buffer)),
    );
    if (index === null) return false;
    setReadBoundary(buffer, index);
    return true;
}

/**
 * Apply WeeChat's authoritative read marker (API transport `last_read_line_id`).
 *
 * A marker that is not among the retained lines is NOT evidence that every line
 * is unread: the bootstrap snapshot requests `lines=0`, so "not found" is the
 * normal first response, and -1 simply means WeeChat has no marker. In both
 * cases the id is remembered so a later history fetch can anchor it exactly, and
 * the boundary is left as it is: unknown until something establishes it, or the
 * boundary this session already committed. Unread counts stay with the hotlist,
 * which is the authoritative source for them.
 *
 * `first_line_not_read` (WeeChat >= 5.0.0) is deliberately not consulted. It only
 * disambiguates `-1`: true means the marker sits before the first line (nothing
 * read), false means it was removed because everything was read. The boundary is
 * derived from the hotlist instead, which is an unread-policy choice, not a claim
 * that the two signals mean the same thing. Honouring "nothing read" would put
 * the boundary before the first line and make every retained line unread — the
 * phantom unread this file exists to prevent, since replayed backlog lines
 * arrive with `notify_level = -1` and create no unread. Measured rationale:
 * `test/fixtures/api-dossier/README.md`, "New 5.0 buffer fields".
 *
 * Re-anchoring is limited to an unresolved boundary for the same reason
 * `applyHistory` limits it: a snapshot that arrives after the user has read to
 * the bottom carries WeeChat's older marker, and honouring it would resurrect
 * unread the user has already seen.
 */
export function applyServerReadMarker(buffer: BufferData, lastReadLineId: number): void {
    buffer.serverReadLineId = lastReadLineId;
    if (buffer.readBoundaryKnown !== true) reanchorReadBoundaryFromServer(buffer);
}

// Sort buffers: pinned first, then by number. Optionally groups by server when orderByServer is true.
export function sortBuffers<T extends BufferPresentation>(
    buffersList: T[],
    orderByServer: boolean,
): T[] {
    const sorted = [...buffersList];
    sorted.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (orderByServer) {
            const serverCmp =
              a.plugin.localeCompare(b.plugin) || a.server.localeCompare(b.server);
            if (serverCmp !== 0) return serverCmp;
        }
        return a.number - b.number;
    });
    return sorted;
}

/**
 * WeeChat's hotlist order: highlights first, then any unread, then buffer number.
 *
 * Reads the raw `notification`/`unread` counts, never `getEffectiveUnread`: the
 * hotlist is the server's unread policy, while the sidebar badge merges in the
 * local tally, and those are different questions. Shared by `hotlistEntries` and
 * the buffer-search dialog's "Unread first" mode so the two cannot drift apart.
 *
 * Pinned buffers are deliberately not hoisted — that is the sidebar's rule, and a
 * mode that claims to be the hotlist has to rank by activity alone.
 */
export function compareBuffersHotlist<T extends BufferPresentation>(
    a: T,
    b: T,
): number {
    const aHighlight = a.notification > 0 ? 2 : 0;
    const bHighlight = b.notification > 0 ? 2 : 0;
    if (aHighlight !== bHighlight) return bHighlight - aHighlight;
    const aUnread = a.unread > 0 ? 1 : 0;
    const bUnread = b.unread > 0 ? 1 : 0;
    if (aUnread !== bUnread) return bUnread - aUnread;
    return a.number - b.number;
}

/**
 * Which buffer types render indented under their server.
 *
 * `query` belongs here. A query buffer is a one-to-one conversation with the
 * same shape as a `private` one; WeeChat just marks it with its own type. The
 * two handler-side copies of this list omitted it, so a query buffer created
 * with indent:true was rewritten to indent:false by the next `_buffer_*` or
 * `_buffer_localvar_changed` that touched it — the indent survived only until
 * something updated the buffer.
 */
export function bufferTypeIndents(type: BufferData["type"]): boolean {
    return type === "channel" || type === "private" || type === "query";
}

// ---- Buffer creation ----
// Accepts either a full BufferMessage from the protocol or a minimal shape
// with just { bufferId, fullName, shortName }. The latter is used for
// inline fallback when WeeChat auto-creates a query buffer from an incoming PM.
export function createBuffer(message: {
  pointers?: string[];
  full_name: string;
  short_name: string;
  title?: RichTextPart[] | string;
  hidden?: number;
  number?: number;
  type?: number;
  modes?: string;
  notify?: number;
  local_variables?: Record<string, string>;
}): BufferData {
    const id = (message.pointers && message.pointers[0]) || "";
    const fullName = message.full_name;
    const shortName = message.short_name;
    const trimmedName = trimmedBufferName(shortName);
    const prefix = bufferNamePrefix(shortName);
    const title = Array.isArray(message.title)
        ? message.title
        : message.title
            ? parseRichText(message.title)
            : [];
    const localVars = message.local_variables || {};
    const type = (localVars.type as BufferData["type"]) || "other";
    const indent = bufferTypeIndents(type);
    const plugin = localVars.plugin || "";
    const server = localVars.server || "";
    const pinned = isPinnedBuffer(localVars);
    const hideBufferLineTimes = message.type === 1;
    const serverSortKey = bufferServerSortKey(plugin, server, type, shortName);

    const buffer: BufferData = {
        id,
        fullName,
        shortName,
        hidden: !!message.hidden,
        trimmedName,
        nameClasses: [],
        prefix,
        number: message.number ?? 0,
        title,
        rtitle: title.map((t) => t.text).join(""),
        lines: [],
        allLinesFetched: false,
        newestWindowFetched: false,
        lastSeen: -1,
        readBoundaryKnown: false,
        readBoundaryId: null,
        pendingReadBoundaryUnread: 0,
        localUnread: 0,
        unread: 0,
        notification: 0,
        notify: message.notify ?? 3,
        nicklist: {},
        localVariables:
          Object.keys(localVars).length > 0 ? { ...localVars } : undefined,
        serverSortKey,
        indent,
        bufferType: message.type ?? 0,
        type,
        plugin,
        server,
        hideBufferLineTimes,
        pinned,
        ...(typeof message.modes === "string" ? { modes: message.modes } : {}),
        active: false,
    };

    return buffer;
}

/**
 * Short (HH:MM) timestamp formatter used for every buffer line.
 *
 * `date.toLocaleTimeString("en-US", {hour, minute, hour12})` re-resolves the whole
 * locale + options bag on every call: measured 29.6 µs/call in Node 26 / V8 on an
 * M1 Pro, versus 0.67 µs for `format()` on a formatter built once — a ~45x
 * difference on a per-line hot path. Per ECMA-413, toLocaleTimeString(locale,
 * options) is exactly GetOrCreateDateTimeFormat(locale, options).format(this), so
 * the two produce the same string.
 *
 * The formatter itself is still 12% of the flood workload, so the common case
 * bypasses it: when the formatter resolves to the h23 hour cycle its output is
 * exactly `zero-padded local hour : zero-padded local minute`, which is two
 * Date accessors and a string concat (68 ns versus 672 ns, verified identical
 * over 401k dates). If a platform ever resolved en-US + hour12:false to a
 * different hour cycle the Intl formatter is used instead, so the produced
 * string cannot differ from the original expression.
 *
 * Invalid dates keep the built-in behaviour: format() throws RangeError where
 * toLocaleTimeString returns "Invalid Date".
 */
const SHORT_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
};
const SHORT_TIME_FORMAT = new Intl.DateTimeFormat("en-US", SHORT_TIME_OPTIONS);
const SHORT_TIME_IS_H23 = SHORT_TIME_FORMAT.resolvedOptions().hourCycle === "h23";

const pad2 = (n: number): string => (n < 10 ? "0" : "") + n;

/** HH:MM in en-US, identical to date.toLocaleTimeString("en-US", SHORT_TIME_OPTIONS). */
export function formatShortTime(date: Date, time: number): string {
    if (Number.isNaN(time)) {
        return date.toLocaleTimeString("en-US", SHORT_TIME_OPTIONS);
    }
    if (SHORT_TIME_IS_H23) {
        return pad2(date.getHours()) + ":" + pad2(date.getMinutes());
    }
    return SHORT_TIME_FORMAT.format(date);
}

// ---- BufferLine creation ----
export function createBufferLine(message: {
  buffer: string;
  date: number;
  date_long?: number;
  prefix?: string;
  message: string;
  tags_array: string[];
  displayed: number;
  notify_level?: number;
  highlight: number;
  id?: string | number;
  bufferType?: BufferType;
}): BufferLine {
    const date = new Date(message.date);
    const time = date.getTime();
    const prefix = parseRichText(message.prefix);
    const content = parseRichText(message.message);
    const tags = message.tags_array || [];
    const notifyLevel = message.notify_level ?? 0;
    const isUserMessage =
        tags.some((tag) => ['irc_privmsg', 'irc_action', 'irc_notice', 'notify_message', 'notify_private', 'notify_highlight'].includes(tag)) ||
        (!tags.some((tag) => tag.startsWith('irc_')) && !tags.includes('notify_none') &&
            (message.bufferType ? message.bufferType !== 'server' : notifyLevel > 0));
    // Prefer WeeChat's optional id; the deterministic fallback lets older relays remap
    // a boundary across a history refresh when the line content is unchanged.
    const lineId = message.id !== undefined
        ? weechatLineId(message.id)
        : `line:${message.buffer}:${message.date}:${message.prefix || ''}:${message.message}:${tags.join(',')}`;

    const showHiddenBrackets =
      message.tags_array.includes("irc_privmsg") &&
      !message.tags_array.includes("irc_action");

    const prefixtext = prefix.map((p) => p.text).join("");

    // Add highlight class to prefix parts without mutating shared classes from parseRichText.
    // Each BufferLine must own its own classes array to avoid cross-line corruption.
    if (message.highlight) {
        prefix.forEach((p) => {
            p.classes = [...(p.classes || []), "highlight"];
        });
    }

    return {
        prefix,
        content,
        date: time,
        shortTime: formatShortTime(date, time),
        buffer: message.buffer,
        tags,
        highlight: !!message.highlight,
        displayed: !!message.displayed,
        prefixtext,
        text: content.map((c) => c.text).join(""),
        showHiddenBrackets,
        lineId,
        notifyLevel,
        isUserMessage,
        isDateSeparator: false,
    };
}

// ---- Date-change separator injection (moved from the legacy handlers at
// cutover; pure model logic used by both history and live line paths) ----

/**
 * Weekday names for the day-change separator, indexed by Date.getDay().
 *
 * Hoisted because it was rebuilt on every separator, which is the only reason it
 * was worth noticing at all. Weekday and date are both fixed to en-US so the
 * separator reads consistently regardless of the reader's locale.
 */
const DATE_CHANGE_WEEKDAYS = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];
/**
 * Inject a "day changed" separator when the new line falls on a different local
 * day than the buffer's last line.
 *
 * Timestamps may be passed as plain numbers as well as Dates. The hot path has
 * millisecond timestamps already, and building two Date objects plus two
 * `setHours` calls per line measured 343 ns — about 5% of the flood workload —
 * to answer a question that is four number comparisons once the local day
 * window is known.
 *
 * `localDayStart`/`localDayEnd` cache the half-open window
 * [start of day, start of next day) computed from a timestamp with the same
 * `setHours(0, 0, 0, 0)` rounding the exact comparison below uses. Any two
 * timestamps inside one such window are on the same local day, so the cache can
 * only ever prove a true "same day"; a stale or partial window just falls
 * through to the exact comparison. DST days (23 or 25 hours, or a day whose
 * local midnight does not exist) stay correct for the same reason: they can
 * make the fast path miss, never guess wrong.
 */
export function injectDateChangeMessageIfNeeded(
    buffer: BufferData,
    manually: boolean,
    oldDate: Date | number,
    newDate: Date | number,
) {
    if (buffer.bufferType === 1) return; // Free buffers

    const oldMs = typeof oldDate === "number" ? oldDate : oldDate.getTime();
    const newMs = typeof newDate === "number" ? newDate : newDate.getTime();

    const cachedStart = buffer.localDayStart;
    const cachedEnd = buffer.localDayEnd;
    if (
        cachedStart !== undefined &&
        cachedEnd !== undefined &&
        oldMs >= cachedStart &&
        oldMs < cachedEnd &&
        newMs >= cachedStart &&
        newMs < cachedEnd
    ) {
        return; // Both timestamps lie in one cached local-day window.
    }

    // Rebuild the window around the older timestamp and retry. A real day
    // change happens a couple of times a day, so this is not the common path.
    const window = new Date(oldMs);
    window.setHours(0, 0, 0, 0);
    const dayStart = window.getTime();
    window.setDate(window.getDate() + 1);
    window.setHours(0, 0, 0, 0);
    const dayEnd = window.getTime();
    buffer.localDayStart = dayStart;
    buffer.localDayEnd = dayEnd;
    if (newMs >= dayStart && newMs < dayEnd) return;

    // Exact path: identical to the original comparison, on fresh Dates so the
    // caller's values are left alone.
    const oldDay = typeof oldDate === "number" ? new Date(oldDate) : oldDate;
    const newDay = typeof newDate === "number" ? new Date(newDate) : newDate;
    oldDay.setHours(0, 0, 0, 0);
    newDay.setHours(0, 0, 0, 0);

    if (oldDay.valueOf() === newDay.valueOf()) return;

    // Legacy callers without boundary metadata still receive the old index
    // update; production buffers use stable line identities instead.
    if (manually && buffer.readBoundaryKnown === undefined) buffer.lastSeen++;
    const datePlusOne = new Date(oldDay.getTime());
    datePlusOne.setDate(datePlusOne.getDate() + 1);
    datePlusOne.setHours(0, 0, 0, 0);

    let content = `\u001943\u2500`; // Day change color (code 43 = chat_day_change) + box drawing

    // Add day of week
    content += DATE_CHANGE_WEEKDAYS[newDay.getDay()] + " (";
    content += newDay.toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
    });
    if (newDay.getFullYear() !== oldDay.getFullYear()) {
        content += `, ${newDay.getFullYear()}`;
    }

    if (datePlusOne.valueOf() !== newDay.valueOf()) {
        const diff =
          Math.round(
              (newDay.getTime() - oldDay.getTime()) / (24 * 60 * 60 * 1000),
          ) + 1;
        if (diff < 0) {
            content += `, ${Math.abs(diff)} days before`;
        } else {
            content += `, ${diff} days later`;
        }
    }

    content += ")";

    const dateLine = createBufferLine({
        buffer: buffer.id,
        date: newDay.getTime(),
        date_long: 0,
        prefix: "\u001943\u2500",
        message: content,
        tags_array: [],
        displayed: 1,
        notify_level: 0,
        highlight: 0,
    });
    dateLine.lineId = `date:${buffer.id}:${newDay.getTime()}`;
    dateLine.isDateSeparator = true;
    dateLine.isUserMessage = false;

    buffer.lines.push(dateLine);
}

// ---- Nick creation ----
export function createNick(message: {
  pointers: string[];
  prefix: string;
  visible: string;
  name: string;
  color?: string;
  prefix_color?: string;
}): Nick {
    const getNickColorClasses = (colorStr?: string): string[] => {
        const classes: string[] = ["cwf-default"];
        if (!colorStr) return classes;
        // WeeChat internal color code (new API `colors=weechat` encoding):
        // resolve through the shared color parser, keep default if unparseable.
        if (colorStr.includes("\x19")) {
            return parseWeechatNickColor(colorStr) ?? ["cwf-default"];
        }

        if (colorStr.startsWith("weechat")) {
            const match = colorStr.match(/[a-zA-Z0-9_]+$/);
            if (match) {
                return ["cof-" + match[0], "cob-" + match[0], "coa-" + match[0]];
            }
        } else if (/^[a-zA-Z]+(:|$)/.test(colorStr)) {
            const match = colorStr.match(/^[a-zA-Z]+/);
            if (match) classes[0] = "cwf-" + match[0];
        } else if (/^[0-9]+(:|$)/.test(colorStr)) {
            const match = colorStr.match(/^[0-9]+/);
            if (match) classes[0] = "cef-" + match[0];
        }

        if (/:([a-zA-Z]+)$/.test(colorStr)) {
            const match = colorStr.match(/:([a-zA-Z]+)$/);
            if (match) classes.push("cwb-" + match[1]);
        } else if (/:([0-9]+)$/.test(colorStr)) {
            const match = colorStr.match(/:([0-9]+)$/);
            if (match) classes.push("ceb-" + match[1]);
        }

        return classes;
    };

    return {
        prefix: message.prefix,
        visible: message.visible,
        name: message.name,
        prefixClasses: getNickColorClasses(message.prefix_color),
        nameClasses: getNickColorClasses(message.color),
        buffer: message.pointers[0] || "",
        spokeAt: Date.now(),
    };
}

// ---- NickGroup creation ----
export function createNickGroup(message: {
  name: string;
  visible: string;
}): NickGroup {
    return {
        name: message.name,
        visible: message.visible,
        nicks: [],
    };
}

// ---- Svelte Stores ----

export const buffers = writable<Record<string, BufferData>>({});

export const activeBufferId = writable<string>("");

export const weechatVersion = writable<number[]>([]);
// Relay API version string (e.g. "0.6.0") when connected over the new API
// transport; empty on the legacy transport or while disconnected.
export const relayApiVersion = writable<string>("");

export const wconfig = writable<Record<string, string>>({});

export const connected = writable<boolean>(false);


// A pending auto-switch to a private/query buffer WeeChat has not opened yet. The
// nick alone is not enough: two IRC servers can each open a query buffer for the
// same nick, so the originating server is carried along (null = context unknown).
// `requestId` identifies one request so an older click timeout cannot clear a
// newer identical request.
let pendingSwitchRequestSeq = 0;

/** Fresh pending-switch payload for `nick` inside the `server` context. */
export function newPendingSwitch(nick: string, server: string | null): PendingQuery {
    return { nick, server, requestId: ++pendingSwitchRequestSeq };
}

/** Whether a buffer that just opened is the one a pending switch asked for. */
export function matchesPendingSwitch(buffer: BufferData, pending: PendingQuery | null): boolean {
    if (!pending) return false;
    if (buffer.shortName.toLowerCase() !== pending.nick.toLowerCase()) return false;
    return pending.server === null || buffer.server === pending.server;
}

/** Clear the pending switch only while it is still the request `requestId`
 * belongs to, so an older click timeout cannot drop a newer request. */
export function clearPendingSwitchIfCurrent(requestId: number): void {
    if (get(pendingBufferSwitch)?.requestId === requestId) pendingBufferSwitch.set(null);
}

import { type Writable } from "svelte/store";
import { bufferNamePrefix, bufferServerSortKey, isPinnedBuffer, trimmedBufferName } from "#lib/bufferNaming.ts";
export const pendingBufferSwitch: Writable<PendingQuery | null> = writable<PendingQuery | null>(null);

export const previousBufferId = writable<string>("");

// Tracks which buffers have local-only unread messages (not reported by WeeChat).
// Used by setActiveBuffer to preserve lastSeen when switching back to buffers with unreads.
export const localUnreadBuffers = writable<Set<string>>(new Set());

// Tracks buffer IDs whose hotlist was explicitly cleared by setActiveBuffer but
// WeeChat may not have processed yet. Prevents handleHotlistInfo from restoring
// stale WeeChat counts during rapid buffer switching.
export const hotlistClearedBuffers = writable<Set<string>>(new Set());

// Tracks whether the user is scrolled to the bottom of the chat buffer.
// Used by handlers to avoid marking newly arrived lines as "unread" when
// the user is at the bottom (similar to AngularJS bufferBottom behavior).
export const bufferBottom = writable(true);

// Number of visible lines in the chat container, measured from actual DOM dimensions
// (container height / line height + 10). Default 100 used until first measurement.
export const linesPerScreen = writable(100);

// Max buffer lines for memory limiting: 2 screenfuls + 10, clamped to [200, 1000].
// Dynamic — recalculated when viewport/font changes via recalculateLinesPerScreen().
export const maxBufferLines = derived(linesPerScreen, ($lps) =>
    Math.min(1000, Math.max(200, 2 * $lps + 10)),
);

// Called by ChatView after measuring DOM dimensions on resize or font change.
export function recalculateLinesPerScreen(numLines: number) {
    linesPerScreen.set(Math.max(50, numLines));
}

/*
 * Sync phase: the window in which WeeChat's hotlist counts are about to become
 * authoritative for a connection. It is owned by the connection init that actually
 * awaits both round trips: opened just before the buffer snapshot is requested and
 * closed once this connection's hotlist baseline has been applied. Both bounds are
 * protocol events the client explicitly awaits, so the phase is bounded by the round
 * trip that defines it — it cannot outlive the baseline, and it never suppresses
 * unread counters merely because history is slow.
 *
 * The phase is generation-scoped: beginSyncPhase() returns the generation it opened,
 * and endSyncPhase(generation) ignores a generation that is no longer current. A
 * superseded connect attempt that fails late therefore cannot close a newer
 * connection's phase, and the periodic hotlist poll (which holds no generation)
 * cannot close it either. endSyncPhase() without an argument is the unconditional
 * exit used by disconnect; it is also what a unit test uses to model a baseline.
 *
 * Stale responses are a separate, already-solved concern: connectionManager's
 * connectionGeneration discards messages from superseded sockets (onMessage) and
 * resetAllState() rejects their pending callbacks, so a superseded attempt can never
 * apply an old buffer or hotlist snapshot in the first place.
 *
 * Read-boundary resolution is a separate, per-buffer lifecycle and is deliberately
 * not part of this flag: a buffer stays `readBoundaryKnown === false` until history
 * or an explicit read action proves where the boundary falls (setActiveBuffer ->
 * pendingReadBoundaryUnread -> resolvePendingReadBoundary, or the post-baseline rule
 * in handleLineInfo).
 */
let syncGeneration = 0;
let baselinePending = false;
let baselineApplied = false;

/** Open the sync phase for a new connection; returns its generation token. */
export function beginSyncPhase(): number {
    syncGeneration += 1;
    baselinePending = true;
    baselineApplied = false;
    return syncGeneration;
}

/**
 * Record that a hotlist baseline has been applied, so the counts behind a read
 * boundary are authoritative. Called by both transports when they apply the
 * baseline (API hotlist reducer, legacy handleHotlistInfo).
 */
export function markHotlistBaselineApplied(): void {
    // Only an open phase can be authorized; a poll outside a phase marks nothing,
    // and a close that never saw a baseline resolves nothing from counts.
    if (baselinePending) baselineApplied = true;
}

/**
 * Closing is a protocol event: when a hotlist baseline has actually been applied,
 * buffers whose boundary could not be placed earlier can be resolved, because a
 * zero count was not evidence of "read" before the baseline and is after it. A
 * cancelled or failed attempt applied no baseline, so it must not resolve anything
 * from counts that never arrived.
 *
 * A disconnect closes it too, and that is not a convenience: no hotlist baseline
 * can ever arrive for a closed connection, so a phase left open here stays open
 * until some later attempt closes it, and every count in between is read as if a
 * baseline were still coming. Each transport closes it in its session reset,
 * before the stores are wiped.
 */
export function endSyncPhase(generation?: number): void {
    if (generation !== undefined && generation !== syncGeneration) return;
    baselinePending = false;
    if (!baselineApplied) return;
    baselineApplied = false;
    resolveUnresolvedReadBoundaries();
}

/** Place every still-unresolved read boundary now that the baseline is in. */
function resolveUnresolvedReadBoundaries(): void {
    buffers.update((current) => {
        const copy: Record<string, BufferData> = {};
        let changed = false;
        for (const id in current) {
            const buf = current[id];
            if (!buf) continue;
            if (buf.readBoundaryKnown === true) {
                copy[id] = buf;
                continue;
            }
            const updated = { ...buf };
            if (resolveReadBoundaryAfterHistory(updated)) {
                changed = true;
                copy[id] = updated;
            } else {
                copy[id] = buf;
            }
        }
        return changed ? copy : current;
    });
}

export function isSyncing(): boolean {
    return baselinePending;
}

/**
 * Revision numbers for published buffer objects.
 *
 * Svelte's own equality never suppresses an object notification:
 * `safe_not_equal` returns true for any non-null object, including the identical
 * reference (verified against the svelte source and by test). A selector
 * therefore cannot become selective by "returning the same object" — it has to
 * compare something Svelte can compare, and an integer is the cheapest one.
 *
 * Every published BufferData object gets a stable revision the first time it is
 * looked at. A writer that replaces the buffer hands out a new object and gets a
 * new revision; a writer that leaves it alone keeps the old one. That turns "did
 * the buffer I am looking at change?" into a number comparison. It relies on the
 * publication invariant pinned in buffer-identity-contracts.test.ts: a preserved
 * reference must mean preserved content.
 */
const bufferRevisions = new WeakMap<object, number>();
let bufferRevisionSeq = 0;

/** Stable revision of a published buffer object; 0 for "no buffer". */
function revisionOf(buffer: BufferData | null): number {
    if (!buffer) return 0;
    let revision = bufferRevisions.get(buffer);
    if (revision === undefined) {
        revision = ++bufferRevisionSeq;
        bufferRevisions.set(buffer, revision);
    }
    return revision;
}

/**
 * Change signal for the buffer the user is looking at.
 *
 * Depends on `buffers` — the only store whose publication can replace the active
 * buffer's object — and reads `activeBufferId` imperatively. Reading the id
 * rather than depending on it is deliberate: `setActiveBuffer` publishes the id
 * before the buffer map, so a derived that depended on both would recompute in
 * between and publish the target while its `active` flag and read boundary were
 * still the previous ones. Depending on `buffers` alone means the single
 * recompute happens after both are consistent.
 *
 * Its value is a number, so Svelte's own equality does the suppression: a line
 * arriving in a background buffer, a hotlist poll that clones background
 * buffers, or a nick diff elsewhere all recompute this to the same integer and
 * notify nobody.
 */
const currentBufferRevision = derived(
    buffers,
    ($buffers: Record<string, BufferData>) => revisionOf($buffers[get(activeBufferId)] ?? null),
);

export const currentBuffer = derived(
    currentBufferRevision,
    () => get(buffers)[get(activeBufferId)] ?? null,
);

/**
 * The nick WeeChat reports for the server connection the current buffer belongs
 * to — the fallback ChatView shows as "my nick".
 *
 * It lives on a *different* buffer (the `type: 'server'` buffer), so it cannot
 * ride on currentBuffer: once currentBuffer is selective it deliberately stops
 * publishing when some other buffer changes, and a `/nick` is exactly such a
 * change. Making the dependency explicit is the cheap fix — the value is a
 * string, so Svelte's own equality suppresses every publication where the nick
 * did not actually change, which is all of them except `/nick` and reconnect.
 */
export const serverNick = derived(
    buffers,
    ($buffers: Record<string, BufferData>) => {
        const current = $buffers[get(activeBufferId)];
        if (!current) return '';
        for (const key in $buffers) {
            const candidate = $buffers[key];
            if (!candidate || candidate.type !== 'server') continue;
            if (candidate.plugin === current.plugin && candidate.server === current.server) {
                return candidate.localVariables?.nick ?? '';
            }
        }
        return '';
    },
);

// Visible buffers: filters out hidden buffers.
export const visibleBuffers = derived(buffers, ($buffers) =>
    Object.values($buffers).filter((b) => !b.hidden),
);

// Sorted visible buffers: combines filtering + sorting in a single reactive source.
export const sortedVisibleBuffers = derived(
    [buffers, settings],
    ([$buffers, $settings]) =>
        sortBuffers(
            Object.values($buffers).filter((b) => !b.hidden),
            $settings.orderbyserver,
        ),
);

// ---- Store helpers ----
export function addBuffer(buffer: BufferData) {
    // Use update() to merge with current store state, preventing overwrites
    // of concurrent changes from other handlers.
    buffers.update((current) => ({ ...current, [buffer.id]: buffer }));
}

export function getBuffer(bufferId: string): BufferData | undefined {
    return get(buffers)[bufferId];
}

/**
 * Find a buffer by short name and type filter (case-insensitive).
 * Used for /query to locate existing PM buffers before creating new ones.
 */
export function findBufferByShortName(
    name: string,
    types?: BufferType[],
    server?: string | null,
): BufferData | undefined {
    const lower = name.toLowerCase();
    return Object.values(get(buffers)).find((b) => {
        if (b.shortName.toLowerCase() !== lower) return false;
        if (types && types.length > 0 && !types.includes(b.type as BufferType)) return false;
        // A nick can be queried on several IRC servers at once; only the one in
        // this server context is the intended target (null = context unknown).
        if (server !== undefined && server !== null && b.server !== server) return false;
        return true;
    });
}



/**
 * Did this history response actually establish the buffer's newest window?
 *
 * The page's history gate is one-shot per session, so a response that carried no
 * window must not close it. `lines=0` is answered with an empty array and is not
 * "history start reached" — it is a request that asked for nothing. A genuinely
 * empty buffer is answered by fewer lines than requested, which does count.
 */
export function historyWindowEstablished(lineCount: number, complete: boolean): boolean {
    return lineCount > 0 || complete;
}

/**
 * Hard ceiling for a buffer a reader has deliberately paged into.
 *
 * 4096 is not an arbitrary number: it is WeeChat's own default for
 * `weechat.history.max_buffer_lines_number`, the limit on how many lines a
 * buffer keeps in memory before the relay is even asked. Matching it means the
 * client stops exactly where WeeChat stops, so a reader can never be capped
 * short of what the relay is able to hand back. A live probe confirmed the
 * effect: 6 000 lines planted into a channel, and the relay could only ever
 * return 4096 of them.
 *
 * Depth is not free and nothing virtualizes it yet. Measured in a production
 * build (docs/perf-ui-2026-10.md): 13 DOM nodes per retained row, ~23 KB of JS
 * heap per row, and ~0.2 ms more latency for every live message per held row —
 * a new line appears in ~0.25 s at 1 000 rows and ~0.9 s at 4 000, where a page
 * also starts causing 137–160 ms main-thread blocks. That is the accepted price
 * of reading a backlog this deep; a buffer nobody pages stays at the far cheaper
 * screen cap. Going past 4096 would mean raising WeeChat's own option too, and
 * virtualizing the row list.
 */
const HISTORY_LINE_CEILING = 4096;

/**
 * The line cap that applies to one buffer.
 *
 * A buffer holds the screen-derived cap until the reader pages upward, and each
 * deliberate page raises that buffer's own limit. Depth follows intent: a
 * buffer nobody scrolls into stays cheap.
 */
export function lineLimitWith(buffer: BufferData, screenCap: number): number {
    return buffer.historyLimit ?? screenCap;
}

export function lineLimitFor(buffer: BufferData): number {
    return lineLimitWith(buffer, get(maxBufferLines));
}

/**
 * True when a buffer has been paged to the depth ceiling, so no further page can
 * widen its window. Deliberately a statement about the buffer's own cap and not
 * about how many lines it holds: WeeChat's smart filter legitimately drops lines
 * from a history page, so a buffer at the ceiling can hold fewer lines than the
 * cap allows — 4,090 of 4,096 on the test fixture — and a line-count test would
 * call that room to grow when there is none.
 */
export function historyCappedFor(buffer: BufferData): boolean {
    return (buffer.historyLimit ?? 0) >= HISTORY_LINE_CEILING;
}

/**
 * The one place that decides a search for a visible line is over: the buffer shows
 * nothing, and its cap already sits at the deepest window either relay answers for.
 *
 * Both history paths consult it — the gate stops asking, and `runHistoryPage`
 * refuses a widening page — because they reach this state by different routes (the
 * gate by doubling, the reader by paging upward) and must not disagree about when
 * further asking is pointless.
 */
export function historySearchIsOver(buffer: BufferData): boolean {
    return buffer.lines.length === 0 && historyCappedFor(buffer);
}

/**
 * What the page's history gate asks for when a buffer is on screen.
 *
 * `newest` — this session has not yet seen the relay's newest window.
 * `deeper` — it has, and every line in it was hidden. WeeChat counts the
 * newest-N window over RAW lines, so a join/part-heavy channel can answer N
 * smart-filtered lines and zero visible ones. Asking for the same N again would
 * return the same N, so each further page doubles the window it reaches back
 * into. That window is `growHistoryLimit` — the same number the buffer is then
 * allowed to hold, so no page can fetch more than the buffer may keep. The hunt
 * ends when something renders, history start is reached, or the cap has reached
 * the deepest window either relay answers for.
 * `none` — one of those three happened.
 */
export type HistoryGateAction = 'none' | 'newest' | 'deeper';

export function historyGateAction(buffer: BufferData): HistoryGateAction {
    if (buffer.allLinesFetched) return 'none';
    if (!buffer.newestWindowFetched) return 'newest';
    if (buffer.lines.length > 0 || historySearchIsOver(buffer)) return 'none';
    return 'deeper';
}

/**
 * Raise one buffer's cap one doubling step toward the ceiling, and return it.
 *
 * A cap is retention permission, not allocation — raising it costs nothing until
 * lines actually arrive — so it can be raised before the request that fills it.
 *
 * One cursor, deliberately: what a page asks for and what the buffer may then
 * hold are the same number, because a legacy history page *replaces* the window
 * (`handleLineInfo` with `clearLinesBufferId`) and is trimmed to the cap as it
 * arrives. Ask deeper than the cap and the lines that page found — always the
 * oldest of a filtered window — are dropped on arrival. Sized in lockstep, no
 * page can fetch something the buffer is not allowed to keep.
 */
export function growHistoryLimit(bufferId: string): number {
    const buffer = getBuffer(bufferId);
    const screenCap = get(maxBufferLines);
    const limit = Math.min(HISTORY_LINE_CEILING, Math.max(screenCap, (buffer?.historyLimit ?? screenCap) * 2));
    if (!buffer || buffer.historyLimit === limit) return limit;
    buffers.update((current) => {
        const buf = current[bufferId];
        if (!buf) return current;
        return { ...current, [bufferId]: { ...buf, historyLimit: limit } };
    });
    return limit;
}

/** Floor for a history page; the reason is in historyPageSize. */
const MIN_HISTORY_PAGE = 100;

/**
 * How many raw lines a history page asks for.
 *
 * Both relays answer a lines request as "the newest N lines". Neither can be
 * asked for lines older than what the client already holds — live probe:
 * `after=` and `before=` are accepted and ignored, each answering exactly what
 * `lines` alone answers — so a page is sized as the whole window the buffer may
 * now retain. That also
 * bounds the ask: the cap doubles, the request follows the cap, and the ceiling
 * stops both.
 *
 * The floor exists because `lines=0` / `last_line(-0)` is answered with an empty
 * array, which a caller cannot tell apart from "there is nothing older".
 */
export function historyPageSize(requested: number, limit: number): number {
    return Math.max(requested, limit, MIN_HISTORY_PAGE);
}

/** Headroom above one screenful for a buffer's first window. */
const INITIAL_WINDOW_HEADROOM = 10;

/**
 * How much a buffer fetches before the reader asks for more.
 *
 * One screenful, not the whole retention cap. A buffer that opens already at the
 * cap has no room left for live traffic to grow it, and it renders the maximum
 * number of rows before anybody asked for depth. Depth is what a deliberate page
 * is for — see fetchMoreLines.
 */
export function initialHistoryWindow(): number {
    return get(linesPerScreen) + INITIAL_WINDOW_HEADROOM;
}

/**
 * Whether switching to a buffer should first pull more of its history.
 *
 * Both transports ask this the same question of the same buffer state, and both
 * ask it for the same reason: a buffer with no read position, or one holding
 * less than a screenful, has nothing for the read marker to sit against. Only
 * the fetch itself differs between them, and it must — that half is transport.
 */
const SWITCH_FETCH_BELOW_LINES = 20;
export const SWITCH_FETCH_REQUEST_LINES = 100;

/**
 * How long a queued batch of lines may wait for a frame before it is forced out.
 *
 * Both transports schedule their flush on `requestAnimationFrame` and arm this
 * timer as the guarantee that a batch still lands when no frame ever arrives —
 * a hidden tab, a page that never paints. One number, because a reader should not
 * get lines promptly on one relay and a tenth of a second late on the other.
 */
export const LINE_FLUSH_FALLBACK_MS = 100;

export function shouldFetchOnBufferSwitch(buffer: BufferData): boolean {
    return (buffer.lastSeen < 0 || buffer.lines.length < SWITCH_FETCH_BELOW_LINES)
        && !buffer.newestWindowFetched;
}

/** What a transport hands to `runHistoryPage`: the page it wants and its own fetch. */
export interface HistoryPageRequest {
    /** Lines the caller asked for. 0 means "whatever the window needs", see `historyPageSize`. */
    numLines: number;
    /**
     * A page somebody asked for, as opposed to the window a buffer opens with:
     * the reader paging upward, the reader's explicit control, or the history
     * gate hunting for a line worth showing. It widens this buffer's own cap
     * (`growHistoryLimit`), and the page is sized to the widened cap.
     */
    deliberate: boolean;
    /**
     * The transport's pending set and this buffer's key in it. They stay per transport on
     * purpose: legacy keys a buffer as `0x…` and the API by its store id, and a pending fetch
     * is work one transport still owes — a shared set would let one transport's in-flight
     * request silence the other's.
     */
    pending: Set<string>;
    pendingKeyFor: (buffer: BufferData) => string;
    /**
     * The window a page nobody asked for must cover. The API transport merges a page into what
     * it holds, so one screenful is enough; legacy replaces the window, so it has to floor the
     * page at the lines the buffer already holds.
     */
    heldWindow: (buffer: BufferData) => number;
    /**
     * Ask this transport for the page. `null` means the answer arrived but describes a window
     * that is no longer current — a clear or a dropped batch — and nothing may be written.
     */
    fetch: (buffer: BufferData, pageLines: number, bufferId: string) => Promise<{ received: number; complete: boolean } | null>;
}

/**
 * One page of history, whatever the transport.
 *
 * The gates, the page size, the two flags a completed page sets and the pending
 * bookkeeping were written twice, once per transport, and a fix had to land in both: the
 * `newestWindowFetched` gate that made a legacy buffer re-fire the switch fetch on every
 * batch, and the rule that a transient error must never mark history finished, are the same
 * rule in both files. What stays in the caller is exactly the protocol: how to address the
 * buffer, how to ask, and how the answer is applied.
 */
export async function runHistoryPage(
    explicitBufferId: string | undefined,
    { numLines, deliberate, pending, pendingKeyFor, heldWindow, fetch }: HistoryPageRequest,
): Promise<void> {
    const bufferId = explicitBufferId ?? get(activeBufferId);
    const buffer = getBuffer(bufferId);
    if (!buffer) throw new Error('No active buffer');

    // Prevent redundant fetches when all lines have already been loaded
    if (buffer.allLinesFetched) return;

    // A widening page with nothing on screen and the cap already at the ceiling has
    // nothing left to widen, and both relays answer a lines request as "the newest
    // N raw lines": asking for that window again returns it unchanged, which is the
    // loop this path exists to avoid. `historyGateAction` stops on the same
    // predicate; this covers the route that does not come from the gate.
    if (deliberate && historySearchIsOver(buffer)) return;

    const pendingKey = pendingKeyFor(buffer);
    if (pending.has(pendingKey)) return;
    pending.add(pendingKey);

    // A widening page asks for exactly the window it just raised the buffer to
    // keep: `growHistoryLimit` returns the cap after widening, and the page is
    // sized to that number. Stated as one value rather than as a clamp between
    // two constants, because the two only happened to fit before (the smallest
    // page is 100 lines, the smallest cap is 200) and a caller that asked for
    // more than the buffer may retain would have the relay do work the buffer
    // then throws away — by trimming, which is where a filtered channel's real
    // conversation sits.
    const pageLines = deliberate
        ? growHistoryLimit(bufferId)
        : historyPageSize(numLines, heldWindow(buffer));

    try {
        const result = await fetch(buffer, pageLines, bufferId);
        if (result === null) return;
        buffers.update((current) => {
            const buf = current[bufferId];
            if (!buf) return current;
            return {
                ...current,
                [bufferId]: {
                    ...buf,
                    // Only a page that came back short means the beginning of history was
                    // reached. Timeouts, protocol errors and connection drops are transient and
                    // must leave the gate open for the next attempt.
                    allLinesFetched: result.complete,
                    // The window was fetched whether or not it added lines. Setting this only on
                    // newly-applied lines is what made the switch fetch re-fire forever on a
                    // buffer whose window was already complete.
                    newestWindowFetched: historyWindowEstablished(result.received, result.complete),
                },
            };
        });
    } catch (err) {
        console.warn('[fetchMoreLines] fetch failed, will retry on next attempt:', String(err));
    } finally {
        pending.delete(pendingKey);
    }
}


/**
 * Shallow-copy a single buffer with partial field overrides.
 * Returns a new BufferData object — caller must apply via `buffers.update()` merge.
 */
export function updateBuffer(
    bufferId: string,
    overrides: Partial<BufferData>,
): BufferData | undefined {
    const buf = get(buffers)[bufferId];
    if (!buf) return undefined;
    return { ...buf, ...overrides };
}

/**
 * Copy a buffer's mutable nested structures (lines, nicklist) along with field overrides.
 * Line objects are immutable after creation, so the lines array is a fresh shallow copy
 * (callers mutate the array in-place, e.g. splice/push) while sharing line references.
 * Returns a new BufferData object — caller must apply via `buffers.update()` merge.
 */
export function updateBufferDeep(
    bufferId: string,
    overrides: Partial<BufferData> = {},
): BufferData | undefined {
    const buf = get(buffers)[bufferId];
    if (!buf) return undefined;
    return {
        ...buf,
        lines: [...buf.lines],
        nicklist: { ...buf.nicklist },
        localVariables: buf.localVariables ? { ...buf.localVariables } : undefined,
        ...overrides,
    };
}


export function setActiveBuffer(bufferId: string): boolean {
    const currentBuffers = get(buffers);
    const buffer = currentBuffers[bufferId];
    if (!buffer) return false;

    const prevId = get(activeBufferId);
    if (prevId && currentBuffers[prevId]) {
        const prev = currentBuffers[prevId];
        if (DEBUG_BUFFERS)
            console.log(
                "[buffer switch]",
                prev.shortName || prev.fullName,
                "→",
                buffer.shortName || buffer.fullName,
            );
        // Selecting the open buffer again leaves nothing, so the way back stays.
        if (prevId !== bufferId) previousBufferId.set(prevId);
    } else if (prevId) {
        if (DEBUG_BUFFERS)
            console.log(
                "[buffer switch]",
                "(none)",
                "→",
                buffer.shortName || buffer.fullName,
            );
    }

    if (DEBUG_BUFFERS)
        console.log(
            "[setActiveBuffer] target:",
            buffer.shortName,
            "| lines:",
            buffer.lines.length,
            "| lastSeen:",
            buffer.lastSeen,
            "| localUnread:",
            buffer.localUnread,
            "| unread:",
            buffer.unread,
            "| notification:",
            buffer.notification,
        );

    // Preserve an exact saved boundary. On first connect, use WeeChat's hotlist count
    // to infer the oldest unread message from the loaded snapshot, including adjacent
    // status/date rows in the unread section. Keep the boundary unknown only until lines load.
    const existingBoundary = getReadBoundaryIndex(buffer);
    const pendingUnread = Math.max(buffer.pendingReadBoundaryUnread || 0, getEffectiveUnread(buffer));
    // WeeChat's own marker is exact; the hotlist count only guesses where the
    // unread region starts, so it is the fallback.
    const serverBoundary = existingBoundary === null ? findServerReadBoundaryIndex(buffer) : null;
    const inferredBoundary = existingBoundary === null && serverBoundary === null
        ? inferReadBoundaryFromHotlist(buffer, pendingUnread)
        : null;
    const targetBoundaryKnown = existingBoundary !== null || serverBoundary !== null || inferredBoundary !== null;
    const targetLastSeen = existingBoundary ?? serverBoundary ?? inferredBoundary ?? -1;

    if (DEBUG_BUFFERS)
        console.log("[setActiveBuffer] targetLastSeen:", targetLastSeen, "known:", targetBoundaryKnown);

    // Build a new buffers object with immutable updates to avoid in-place
    // mutations that can race with concurrent handler updates (e.g. hotlist).
    const updatedBuffers: Record<string, BufferData> = {};
    for (const id in currentBuffers) {
        const buf = currentBuffers[id];
        if (!buf) continue;
        if (id === prevId) {
            // Leaving a buffer means every currently displayed line has been seen.
            // Selecting the open one again comes here too, and it stays open.
            const updated = { ...buf, active: id === bufferId };
            setReadBoundary(updated, updated.lines.length - 1);
            updated.unread = 0;
            updated.notification = 0;
            updatedBuffers[id] = updated;
        } else if (id === bufferId) {
            const updated = {
                ...buf,
                lines: [...buf.lines],
                nicklist: { ...buf.nicklist },
                active: true,
                unread: 0,
                notification: 0,
                localUnread: 0,
            };
            if (targetBoundaryKnown) {
                setReadBoundary(updated, targetLastSeen);
            } else {
                setReadBoundaryUnknown(updated);
                updated.pendingReadBoundaryUnread = pendingUnread;
            }
            updatedBuffers[id] = updated;
        } else {
            updatedBuffers[id] = buf;
        }
    }

    // Discard old lines above the dynamic limit, with the same re-anchoring the
    // transports apply after an append. `trimBufferLines` also compensates
    // `localUnread` for the removed prefix; here that counter has just been
    // zeroed for this buffer, so the compensation cannot fire.
    trimBufferLines(updatedBuffers[bufferId]!, lineLimitFor(updatedBuffers[bufferId]!));

    activeBufferId.set(bufferId);
    activeBufferChanged.update((n) => n + 1);
    // Use update() to merge only the changed buffers (prev and target) with
    // current store state, preventing overwrites of concurrent changes from
    // other handlers on unaffected buffers.
    buffers.update((current) => {
        const merged = { ...current };
        if (prevId && updatedBuffers[prevId]) {
            merged[prevId] = updatedBuffers[prevId];
        }
        if (updatedBuffers[bufferId]) merged[bufferId] = updatedBuffers[bufferId];
        return merged;
    });
    // Remove target buffer from localUnreadBuffers tracking since localUnread is now cleared.
    localUnreadBuffers.update((s: Set<string>) => {
        const copy = new Set(s);
        copy.delete(bufferId);
        return copy;
    });
    // Also remove the previous buffer from tracking — its localUnread was zeroed above.
    if (prevId && !currentBuffers[prevId]?.localUnread) {
        localUnreadBuffers.update((s: Set<string>) => {
            const copy = new Set(s);
            copy.delete(prevId);
            return copy;
        });
    }
    // Track the previous buffer as having been cleared — prevents handleHotlistInfo
    // from restoring stale WeeChat counts during rapid buffer switching.
    if (prevId) {
        hotlistClearedBuffers.update((s) => {
            const copy = new Set(s);
            copy.add(prevId);
            return copy;
        });
    }
    // Record the last-viewed buffer for reconnect auto-resume recovery.
    recordLastBuffer(buffer.fullName);
    return true;
}

export function clearAllUnread() {
    // Clear all unread/notification counts and reset readmarkers to the end.
    // Also clear localUnread/lastSeen so readmarkers don't persist for
    // locally-tracked unreads that WeeChat's hotlist doesn't report.
    const current = get(buffers);
    const updatedBuffers: Record<string, BufferData> = {};
    for (const id in current) {
        const buf = current[id];
        if (buf) {
            updatedBuffers[id] = {
                ...buf,
                unread: 0,
                notification: 0,
                localUnread: 0,
                lastSeen: buf.lines.length - 1,
                readBoundaryKnown: true,
                readBoundaryId: buf.lines.length > 0 ? buf.lines[buf.lines.length - 1]?.lineId ?? undefined : null,
                pendingReadBoundaryUnread: 0,
            };
        }
    }
    // Use update() to merge with current store state, preventing overwrites
    // of concurrent changes from other handlers.
    buffers.update((c) => {
        const merged = { ...c };
        for (const id in updatedBuffers) {
            if (updatedBuffers[id]) merged[id] = updatedBuffers[id];
        }
        return merged;
    });
    localUnreadBuffers.update(() => new Set());
    hotlistClearedBuffers.update(() => new Set());

}


export function removeBuffer(bufferId: string, wasActive: boolean) {
    const current = get(buffers);
    const rest = { ...current };
    delete rest[bufferId];
    // Use update() to merge with current store state, preventing overwrites
    // of concurrent changes from other handlers.
    buffers.update((c) => {
        const updated = { ...c };
        delete updated[bufferId];
        return updated;
    });

    if (wasActive) {
        const remaining = Object.keys(rest);
        if (remaining.length === 0) {
            activeBufferId.set("");
        } else {
            const firstId = remaining[0];
            if (firstId) setActiveBuffer(firstId);
        }
    }
}

export function checkAndNavigatePendingNotificationBuffer(): void {
    try {
        const pendingRaw = readString(PENDING_NOTIFICATION_BUFFER_KEY);
        if (!pendingRaw) return;

        const pending = JSON.parse(pendingRaw) as {
          bufferId: string;
          timestamp: number;
      };
        if (DEBUG_BUFFERS)
            console.log(
                "[models] Found pending notification buffer:",
                pending.bufferId,
                "timestamp:",
                new Date(pending.timestamp).toISOString(),
            );

        const currentBuffers = get(buffers);
        if (pending.bufferId in currentBuffers) {
            if (DEBUG_BUFFERS)
                console.log("[models] Buffer exists, navigating to:", pending.bufferId);
            setActiveBuffer(pending.bufferId);
            remove(PENDING_NOTIFICATION_BUFFER_KEY);
        } else {
            console.warn(
                "[models] Pending buffer not found in store, clearing stale entry",
            );
            remove(PENDING_NOTIFICATION_BUFFER_KEY);
        }
    } catch (e) {
        console.error("[models] Error checking pending notification buffer:", e);
        try {
            remove(PENDING_NOTIFICATION_BUFFER_KEY);
        } catch {
            /* ignore */
        }
    }
}
