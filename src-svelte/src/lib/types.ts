// `lib/themes.ts` is dependency-free data, so this type import cannot close a cycle
// with the store modules that import Settings.
import type { Theme } from '#lib/themes.ts';

// WeeChat protocol color types
export type ColorType = 'option' | 'weechat' | 'ext';

export interface ColorInfo {
    type: ColorType;
    name: string;
}

export interface TextAttrs {
    name: string | null;
    override: Record<string, boolean>;
}

export interface RichTextPart {
    text: string;
    fgColor: ColorInfo;
    bgColor: ColorInfo;
    attrs: TextAttrs;
    classes?: string[];
    $$hashKey?: string;
}

// Buffer types from WeeChat. The field is a copy of the buffer's `type` local
// variable: every transport assigns `local_variables.type` straight through
// (`createBuffer`, the buffer-update path and the API reducers), so the union
// lists the values the app branches on plus the ones a real relay is known to
// report — `relay.list` reports `relay`, `relay.raw` reports `debug` (upstream
// `relay_raw_open` sets `localvar_set_type` to "debug"). A plugin can set any
// string, which is why those assignments are casts rather than checks.
export type BufferType = 'server' | 'channel' | 'private' | 'query' | 'channel_temp' | 'other' | 'relay' | 'debug';

// Buffer message types from protocol
export interface BufferMessage {
    pointers: string[];
    full_name: string;
    short_name: string;
    title: RichTextPart[];
    hidden: number;
    number: number;
    type: number;
    notify?: number;
    local_variables?: Record<string, string>;
    /** Legacy hdata `modes` variable; absent on WeeChat < 4.3 (unknown). */
    modes?: string;
}

// Buffer line message from protocol
export interface BufferLineMessage {
    buffer: string;
    date: number;
    date_long: number;
    prefix?: string;
    message: string;
    tags_array: string[];
    displayed: number;
    notify_level: number;
    highlight: number;
    // WeeChat 4.3+ may provide a stable line id; older relays omit it.
    id?: string | number;
}

// Nick message from protocol
export interface NickMessage {
    pointers: string[];
    prefix: string;
    visible: string;
    name: string;
    color?: string;
    prefix_color?: string;
    _diff?: number;
}

// Nicklist group message
export interface NickGroupMessage {
    pointers: string[];
    name: string;
    visible: string;
    group: number;
    _diff?: number;
}

// Hotlist entry
export interface HotlistEntry {
    buffer: string;
    count: number[]; // [index0, message, private, highlight]
}



// ---- Domain Models ----

/**
 * A rendered chat line.
 *
 * This shape is deliberately not a superset of `BufferLineMessage`: it carries
 * only what the app actually reads. `formattedTime` used to live here as
 * `date.toLocaleTimeString()`, computed for every line and read by nothing —
 * no component, route, serialisation or send path touched it. It was removed
 * (commit ff174e48) rather than optimised, because building it cost ~13% of the
 * whole line-construction stage. `formatted-time-removal.test.ts` pins the key
 * set, so re-adding a field here is a visible decision rather than a quiet one.
 */
export interface BufferLine {
    prefix: RichTextPart[];
    content: RichTextPart[];
    date: number;
    shortTime: string;
    buffer: string;
    tags: string[];
    highlight: boolean;
    displayed: boolean;
    prefixtext: string;
    text: string;
    showHiddenBrackets: boolean;
    /** Stable identity used to remap the read boundary across line-array changes. */
    lineId?: string;
    /** WeeChat notify level, retained separately from user-message classification. */
    notifyLevel?: number;
    /** True for PRIVMSG/actions/notices and message lines in non-IRC buffers. */
    isUserMessage?: boolean;
    /** Synthetic day separators are display rows, never user messages. */
    isDateSeparator?: boolean;
    metadata?: PluginMetadata[];
}

export interface Nick {
    /** Relay API nick id; lets nickChanged/nickRemoved locate the nick. */
    nickId?: number;
    prefix: string;
    visible: string;
    name: string;
    prefixClasses: string[];
    nameClasses: string[];
    buffer: string;
    spokeAt?: number;
}

export interface NickGroup {
    name: string;
    visible: string;
    nicks: Nick[];
}


/**
 * The fields presentation reads: names, ordering keys, counts, and tooltip
 * metadata. `BufferData` is exactly this plus message history, nicklists, and
 * the line-bookkeeping that makes them correct.
 *
 * Sidebar projections publish `BufferPresentation` rather than `BufferData` so
 * that a new message — by far the most frequent change in the app — cannot
 * invalidate the object a sidebar row is rendering. Keeping the two types
 * structurally related (one extends the other) is what stops the sidebar and
 * the transport from drifting into two different ideas of what a buffer is.
 */
export interface BufferPresentation {
    id: string;
    fullName: string;
    shortName: string;
    trimmedName: string | null;
    nameClasses: string[];
    prefix: string;
    number: number;
    title: RichTextPart[];
    rtitle: string;
    hidden: boolean;
    localUnread: number;
    unread: number;
    notification: number;
    notify: number;
    serverSortKey: string;
    indent: boolean;
    bufferType: number;
    type: BufferType;
    plugin: string;
    server: string;
    hideBufferLineTimes: boolean;
    pinned: boolean;
    active: boolean;
    localVariables?: Record<string, string>;
    /**
     * IRC channel mode string as WeeChat reports it on the buffer (e.g. "+nt"),
     * measured live: the API relay always carries `modes` ("" when the server
     * never sent MODE); the legacy relay carries it only in the
     * connection-time buffer_info hdata on WeeChat >= 4.3 —
     * absent means unknown, and callers must treat absent and "" alike: show
     * nothing. See api-dossier README buffer field inventory.
     */
    modes?: string;
}

export interface BufferData extends BufferPresentation {
    id: string;
    /** Branded numeric Relay API id; authoritative for API calls. Store key
     *  `id` is always `String(apiBufferId)` — set only by api-store-reducers. */
    apiBufferId?: number;
    /** Increments on every buffer clear; delayed history responses captured
     *  under an older epoch must be rejected. */
    clearEpoch?: number;
    lines: BufferLine[];
    allLinesFetched: boolean;
    /** Line cap this buffer is allowed to retain. Absent means the screen-derived
     *  maxBufferLines. Any page that widens the window raises it — a reader
     *  paging upward, or the history gate hunting for a visible line in a buffer
     *  that renders nothing — so the window a page asks for is never deeper than
     *  what the buffer is allowed to keep. See `growHistoryLimit`. */
    historyLimit?: number;

    /** True once THIS session has fetched the server's newest window for this
     *  buffer. A retained window says nothing about that: it is the window as of
     *  the outage, so freshness has to be a separate fact from how many lines are
     *  currently held. */
    newestWindowFetched: boolean;
    /** Legacy array index retained for compatibility with callers and diagnostics. */
    lastSeen: number;
    /** True when the exact read boundary is known; false means reconnect ambiguity. */
    readBoundaryKnown?: boolean;
    /** Identity of the last read line; null means every retained line is unread. */
    readBoundaryId?: string | null;
    /** Hotlist count retained while more history is needed to infer an initial boundary. */
    pendingReadBoundaryUnread?: number;
    /**
     * Half-open local-day window [localDayStart, localDayEnd) remembered from the
     * last date-change check. Two timestamps inside one window are on the same
     * local day, which lets the hot path answer "same day?" with comparisons
     * instead of Date arithmetic; see injectDateChangeMessageIfNeeded.
     */
    localDayStart?: number;
    localDayEnd?: number;
    /**
     * Line ids the API transport has inserted into `lines`. A superset: trimmed
     * ids stay behind. It exists so a live line can answer "is this line already
     * on screen?" in O(1) instead of scanning every retained line; see
     * `noteLineId` in api-store-reducers.ts for the error direction this trades.
     */
    lineIdsSeen?: Set<string>;
    /**
     * WeeChat's own read marker as reported by the API transport
     * (`buffer.last_read_line_id`): >= 0 is a line id, -1 means WeeChat has no
     * marker, undefined means the transport never reported one (legacy protocol).
     * Remembered because a bootstrap snapshot taken with `lines=0` can never
     * contain the marker line, so the boundary must be re-anchored once history
     * reaches it.
     */
    serverReadLineId?: number;
    nicklist: Record<string, NickGroup>;
    /** An authoritative nicklist snapshot was applied (explicit fetch or a
     *  buffer_opened carrying the tree). Nick deltas alone only build a
     *  partial list, so the switch-time fetch gate reads this, not the
     *  presence of a 'root' group. */
    nicklistFetched?: boolean;
    localVariables?: Record<string, string>;
}

// ---- Pending navigation ----

// A requested auto-switch: WeeChat opens the target buffer asynchronously, so
// the app remembers what the user asked for until the buffer arrives. The nick
// alone is not enough — two IRC servers can each open a query buffer for the
// same nick — and `requestId` identifies one request so an older timeout cannot
// clear a newer identical request.
export interface PendingQuery {
    nick: string;
    /** IRC server the request came from; null means the context is unknown. */
    server: string | null;
    requestId: number;
}
// ---- Connection ----



export interface ConnectionError {
    passwordError: boolean;
    tlsError: boolean;
    securityError: boolean;
    oldWeechatError: boolean;
    hashAlgorithmDisagree: boolean;
    /**
     * The relay rejected the credential's timestamp: the browser's clock and the
     * WeeChat host's clock are further apart than relay.network.time_window
     * (default 5 s). Distinct from passwordError — the password may be perfectly
     * correct and the relay is definitely reachable, so neither the password nor
     * the 'unreachable' message is true here.
     */
    clockSkewError: boolean;
    errorMessage: boolean;
    uploadError: boolean;
    serverUnreachable: boolean;
    /**
     * A pinned relay protocol was tried and nothing on the port answered as that
     * protocol. It names what the app saw, not a verdict: the port may speak the
     * other relay, or nothing may be listening on it, and from here those two
     * look identical. What it buys is the distinction that matters to the user —
     * the first is fixable from the connection form, and the pin is the only part
     * of it the user chose. Distinct from serverUnreachable, which it replaces
     * for this case so the failure is explained once. Only an attempt that never
     * established a session may set it: a session that later dropped has already
     * proved its transport.
     */
    protocolUnansweredError: boolean;
}

/** What the user asked for in Settings → Relay protocol. `auto` means "probe
 *  the address and let the relay decide"; 'api' and 'legacy' pin the transport
 *  and skip the probe. */
export type ProtocolPreference = 'auto' | 'api' | 'legacy';

/** How the buffer-search dialog orders its results.
 *  'number' is the sidebar's own order (pinned first, then server grouping when
 *  the sidebar groups by server, then WeeChat's buffer number); 'unread' is
 *  `compareBuffersHotlist` — highlights, then unread, then buffer number, with no
 *  pinned tier. Only the dialog reads it: the sidebar is not re-sortable. */
export type BufferSearchSort = 'number' | 'unread';

// ---- Settings ----

export interface Settings {
    hostField: string;
    port: string;
    tls: boolean;
    password: string;
    savepassword: boolean;
    autoconnect: boolean;
    useTotp: boolean;
    // Issue #13: the palette used when the system is in dark mode, and the one used
    // when it is in light mode. Either slot may hold any palette, so picking two
    // dark palettes is how a user pins the app to dark regardless of the OS.
    themeDark: Theme;
    themeLight: Theme;
    fontfamily: string;
    fontsize: string;
    customCSS: string;
    iToken: string;
    iAlb: string;
    onlyUnread: boolean;
    noembed: boolean;
    alwaysnicklist: boolean;
    orderbyserver: boolean;
    readlineBindings: boolean;
    useFavico: boolean;
    titleCountsUnread: boolean;
    soundnotification: boolean;
    notificationPermission: 'granted' | 'denied' | 'default';
    enableQuickKeys: boolean;
    showNicklist: boolean;
    showQuickKeys: boolean;
    highlightWords: string;
    debugBuildMetadata: boolean;
    hotlistsync: boolean;
    stylizePrivateChats: boolean;
    enableEmojify: boolean;
    enableFormatting: boolean;
    /** Relay transport selection: 'auto' probes the API handshake and falls
     *  back to the legacy WebSocket protocol for WeeChat < 4.10.1. */
    protocol: ProtocolPreference;
    /** Sort mode for the buffer-search dialog only. Absent from settings saved
     *  before this option existed, so readers must fall back to 'number'. */
    bufferSearchSort?: BufferSearchSort;
    /** Ask before posting a link this buffer already holds. Optional for the same
     *  reason as `bufferSearchSort`: a profile saved before it keeps loading. */
    warnDuplicateLinks?: boolean;
    angularTimeFormat?: string;
    supports_formatting_date?: boolean;
}

// ---- Plugin Embeds ----

// Context object passed to embed callback functions via `fn.call(context)`.
// Callbacks use `this.getElement()` to get the DOM container for injection.
export interface EmbedCallbackContext {
    getElement: () => HTMLDivElement | null;
}

export interface PluginMetadata {
    content: string | ((this: EmbedCallbackContext) => void);
    nsfw: boolean;
    name: string;
    className: string;
    visible: boolean;
}

// ---- Messages ----

/* eslint-disable @typescript-eslint/no-explicit-any -- WeeChat protocol content types are dynamic */
export interface ProtocolMessage {
    id: string;
    objects: {
        pointer: string;
        content: any[];
    }[];
}

/* eslint-enable @typescript-eslint/no-explicit-any */
