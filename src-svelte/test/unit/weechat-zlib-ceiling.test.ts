import { describe, it, expect } from 'vitest';
import { zlibSync } from 'fflate';
import { Protocol } from '#lib/weechat.ts';
import { INFLATED_CEILING } from '#lib/weechat.ts';

// decompressZlib() accumulated chunks with no ceiling, so a zlib bomb from a
// malicious relay or a ws:// man-in-the-middle inflated until the tab ran out
// of memory. Two bounds close it: the protocol's own frame header (length is
// the true uncompressed size, so an over-claim is refused before any
// derivation) and a hard ceiling on the inflated stream itself (a header that
// under-claims cannot stream past it). The ceiling is a choice, not a
// protocol limit; INFLATED_CEILING is the number the code uses.
const PROTOCOL = new Protocol();

/** A WeeChat legacy-protocol frame: int32 length, byte compression flag, body. */
function frame(body: Uint8Array, compression: number, claimedLength?: number): Uint8Array {
    const out = new Uint8Array(5 + body.length);
    new DataView(out.buffer).setInt32(0, claimedLength ?? body.length);
    out[4] = compression;
    out.set(body, 5);
    return out;
}

/** A decompressed body with one `str` object: id "msg" and a payload string. */
function strBody(payload: string): Uint8Array {
    const id = new TextEncoder().encode('msg');
    const data = new TextEncoder().encode(payload);
    const out = new Uint8Array(4 + id.length + 3 + 4 + data.length);
    const dv = new DataView(out.buffer);
    dv.setInt32(0, id.length);
    out.set(id, 4);
    out.set([115, 116, 114], 4 + id.length); // 'str'
    dv.setInt32(4 + id.length + 3, data.length);
    out.set(data, 4 + id.length + 3 + 4);
    return out;
}

describe('decompressZlib output ceiling', () => {
    it('decompresses a frame whose body is ordinary text', async () => {
        const msg = await PROTOCOL.parse(frame(zlibSync(strBody('hello relay')), 1).buffer as ArrayBuffer);
        expect(msg.id).toBe('msg');
        expect(msg.objects[0]!.content).toBe('hello relay');
    });

    it('refuses a frame whose header claims more than the ceiling', async () => {
        // The claim alone is enough: the header check runs before any
        // derivation, so a 20 MiB claim over a small compressed body is
        // refused without inflating anything.
        const tiny = zlibSync(new TextEncoder().encode('small body'));
        const raw = frame(tiny, 1, 20 * 1024 * 1024);
        await expect(PROTOCOL.parse(raw.buffer as ArrayBuffer))
            .rejects.toThrow(/exceeding the 16 MiB ceiling/);
    });

    it('cuts off a stream that inflates past the ceiling while the header under-claims', async () => {
        // A bomb whose header lies small: the real inflated size is past the
        // ceiling, and the mid-stream cut must stop it. 20 MiB of zeros
        // compress to ~20 KiB, so the test stays cheap.
        const bomb = zlibSync(new Uint8Array(INFLATED_CEILING + 4 * 1024 * 1024));
        expect(bomb.length, 'compressed bomb must stay small enough to test').toBeLessThan(1024 * 1024);
        const raw = frame(bomb, 1);
        await expect(PROTOCOL.parse(raw.buffer as ArrayBuffer))
            .rejects.toThrow(/exceeds the 16 MiB ceiling/);
    });
});