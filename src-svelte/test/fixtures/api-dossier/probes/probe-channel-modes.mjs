#!/usr/bin/env node
/**
 * What does WeeChat report when a channel has real modes?
 *
 * Every earlier capture in this dossier shows `modes: ""`, because the fixture
 * server never announced a mode until the `mode` control command existed. This
 * probe announces modes and reads them back over both transports:
 *
 *   - the API relay: the `GET /api/buffers` snapshot `modes` (the
 *     `buffer_modes_changed` event with its snapshot body is already captured
 *     by probe-lifecycle);
 *   - the legacy relay: the hdata `modes` key on `buffer:gui_buffers(*)`, which
 *     is what `legacyConnection.ts` requests for WeeChat >= 4.3.
 *
 * Measured (WeeChat 4.10.1, gbtest): sending `MODE #glowing-bear +nt` makes the
 * API report the buffer's modes as `+tn` — WeeChat stores modes in its own
 * canonical letter order, not the server's order — and clearing them with
 * `-nt` reports `""`, never a bare `+`. The hdata `modes` key is accepted and
 * carries the same string. A synced legacy client watching a live MODE change
 * sees `_buffer_line_added` and no `buffer_modes_changed`: the connection-time
 * hdata read is the only path where modes reach a legacy client.
 *
 * Needs gbtest running with the current fixture IRC server (the `mode` control
 * command must exist):  node src-svelte/test/fixtures/api-dossier/probes/probe-channel-modes.mjs
 */
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import net from 'node:net';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Protocol } from '#lib/weechat.ts';

const API_PORT = 9010;
const LEGACY_PORT = 9001;
const CONTROL_PORT = 16667;
const PASSWORD = 'testpassword123';
const CHANNEL = '#glowing-bear';
const BUFFER = `irc.gbtest.${CHANNEL}`;
const OUT = fileURLToPath(new URL('../raw/channel-modes.json', import.meta.url));

const toHex = (bytes) => Buffer.from(bytes).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const control = (obj) => new Promise((resolve, reject) => {
    const s = net.connect(CONTROL_PORT, '127.0.0.1', () => s.write(JSON.stringify(obj) + '\n'));
    let d = '';
    s.on('data', (c) => { d += c; });
    s.on('end', () => resolve(JSON.parse(d.trim())));
    s.on('error', reject);
});

const apiAuth = () => {
    const ts = Math.floor(Date.now() / 1000);
    const iterations = 100_000;
    const hash = pbkdf2Sync(PASSWORD, String(ts), iterations, 32, 'sha256').toString('hex');
    return 'Basic ' + Buffer.from(`hash:pbkdf2+sha256:${ts}:${iterations}:${hash}`).toString('base64');
};
const apiGet = async (path) => (await fetch(`http://127.0.0.1:${API_PORT}${path}`, { headers: { Authorization: apiAuth() } })).json();
const modesOf = (body, name) => (Array.isArray(body) ? body : body.values ?? []).find((b) => b.name === name)?.modes;

const capture = { capturedAt: new Date().toISOString(), weechat: (await apiGet('/api/version')).weechat_version, steps: [] };
const step = (name, data) => { capture.steps.push({ name, data }); console.log(`[${name}]`, JSON.stringify(data)); };

// 1. Announce modes over the fixture control port. The bot is in the channel,
//    and WeeChat's testuser is autojoined, so the MODE line reaches WeeChat.
const announce = await control({ cmd: 'mode', channel: CHANNEL, modes: '+nt' });
step('control-mode-+nt', announce);
await sleep(700);

// 2. Read the modes back from the API snapshot.
step('api-snapshot', { modes: modesOf(await apiGet('/api/buffers?lines=0'), BUFFER) });

// 3. The `buffer_modes_changed` event itself is already captured in this
// dossier (probe-lifecycle.jsonl) with its full snapshot body; the only new
// fact here is that the same body carries non-empty modes, which step 2's
// snapshot proves and the E2E spec exercises end to end.

// 4. The legacy hdata key that legacyConnection.ts requests on WeeChat >= 4.3.
const lws = new WebSocket(`ws://localhost:${LEGACY_PORT}/weechat`);
lws.binaryType = 'arraybuffer';
const parser = new Protocol();
await new Promise((r) => { lws.onopen = r; });
lws.send(Protocol.formatHandshake({ password_hash_algo: 'pbkdf2+sha512:pbkdf2+sha256:sha512:sha256:plain', compression: 'off' }));
const handshake = await new Promise((resolve) => {
    lws.onmessage = async (event) => resolve((await parser.parse(event.data)).objects?.[0]?.content ?? {});
});
const algo = String(handshake.password_hash_algo ?? '');
const iterations = Number(handshake.password_hash_iterations ?? 0);
const serverNonce = new Uint8Array(Buffer.from(String(handshake.nonce ?? ''), 'hex'));
const clientNonce = new Uint8Array(randomBytes(16));
const salt = new Uint8Array([...serverNonce, 0x3a, ...clientNonce]);
const label = algo.split('+')[1];
const digest = pbkdf2Sync(PASSWORD, Buffer.from(salt), iterations, 32, label);
lws.send(Protocol.formatInit(`${algo}:${toHex(salt)}:${iterations}:${toHex(digest)}`, null));
await sleep(400);
lws.send(Protocol.formatHdata({ id: 1, path: 'buffer:gui_buffers(*)', keys: ['modes,full_name'] }));
let hdataModes = null;
await new Promise((resolve) => {
    lws.onmessage = async (event) => {
        for (const object of (await parser.parse(event.data)).objects ?? []) {
            for (const row of Array.isArray(object.content) ? object.content : []) {
                if (row?.full_name === BUFFER) hdataModes = row.modes;
            }
        }
        resolve();
    };
    setTimeout(resolve, 5000);
});
step('legacy-hdata-modes', { modes: hdataModes });

// 4b. The only messages a synced legacy client receives on a live modes
// change: signal ids are on the message, modesChanged never appears.
lws.send(Protocol.formatSync({}));
await sleep(400);
const signalIds = [];
lws.onmessage = async (event) => {
    const m = await parser.parse(event.data);
    if (typeof m.id === 'string' && m.id.startsWith('_')) signalIds.push(m.id);
};
await control({ cmd: 'mode', channel: CHANNEL, modes: '+m' });
await sleep(2500);
step('legacy-signal-capture', {
    ids: [...new Set(signalIds)],
    note: 'ids seen after a live MODE on a synced legacy client; buffer_modes_changed absent',
});
lws.close();

// 5. Clear the modes and confirm the empty representation.
await control({ cmd: 'mode', channel: CHANNEL, modes: '-nmt' });
await sleep(700);
step('api-snapshot-cleared', { modes: modesOf(await apiGet('/api/buffers?lines=0'), BUFFER) });

writeFileSync(OUT, JSON.stringify(capture, null, 2) + '\n');
console.log(`\nwrote ${OUT}`);
process.exit(0); // the relay sockets would otherwise hold the event loop open
