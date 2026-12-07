#!/usr/bin/env node
/**
 * What JS types does the legacy relay's handshake htb carry?
 *
 * The app's iteration clamp converts `password_hash_iterations` before its
 * range check, because the check admits integers only and `Number.isInteger`
 * rejects strings. This probe records the types the gbtest legacy relay (4.10.1)
 * actually sends, so the conversion rests on a measured wire fact — and on the
 * asymmetry with the REST API, which delivers the same field as a JSON number
 * (`frames/probe-auth.jsonl`).
 *
 * Needs gbtest running (legacy relay on 9001):
 *   node src-svelte/test/fixtures/api-dossier/probes/probe-legacy-handshake-types.mjs
 *
 * The reply is decoded by the app's own parser; the raw head bytes are captured
 * alongside so the htb type encoding (typeKeys/typeValues) is visible too.
 */
import { writeFileSync } from 'node:fs';
import { Protocol } from '#lib/weechat.ts';

const URL_LEGACY = process.env.GB_LEGACY_URL ?? 'ws://localhost:9001/weechat';

const ws = new WebSocket(URL_LEGACY);
ws.binaryType = 'arraybuffer';
const parser = new Protocol();
let rawHeadHex = null;

await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error(`cannot reach ${URL_LEGACY}; is gbtest running?`));
});

ws.send(Protocol.formatHandshake({
    password_hash_algo: 'pbkdf2+sha512:pbkdf2+sha256:sha512:sha256:plain',
    compression: 'off',
}));

const handshake = await new Promise((resolve) => {
    ws.onmessage = async (event) => {
        if (rawHeadHex === null) {
            // [4B length][1B compression][ID: 4B length marker + bytes]. The id
            // here is the NULL marker, so the htb type bytes ('htb', typeKeys,
            // typeValues) start at offset 9.
            rawHeadHex = Buffer.from(new Uint8Array(event.data).slice(0, 24)).toString('hex');
        }
        const message = await parser.parse(event.data);
        resolve(message.objects?.[0]?.content ?? {});
    };
});
ws.close();

const handshakeValueTypes = {};
for (const [key, value] of Object.entries(handshake)) {
    handshakeValueTypes[key] = { jsType: typeof value, value: String(value).slice(0, 40) };
}
const capture = {
    url: URL_LEGACY,
    capturedAt: new Date().toISOString(),
    note: 'Legacy handshake htb: the JS type of every value the relay sent, plus the '
        + 'raw head hex (htb type bytes follow the NULL id marker at offset 9). '
        + 'password_hash_iterations arrives string-typed; the REST API sends the same '
        + 'field as a JSON number (frames/probe-auth.jsonl).',
    rawHeadHex,
    handshakeValueTypes,
};
const out = new URL('../raw/legacy-handshake-types.json', import.meta.url);
writeFileSync(out, JSON.stringify(capture, null, 2) + '\n');
console.log(JSON.stringify(capture, null, 2));