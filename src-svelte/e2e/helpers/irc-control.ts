import net from 'net';

const CONTROL_PORT = 16667;
const CONTROL_HOST = 'localhost';

interface ControlResponse {
  success?: boolean;
  error?: string;
  [key: string]: unknown;
}

function sendCommand(data: Record<string, unknown>): Promise<ControlResponse> {
    return new Promise((resolve, reject) => {
        const client = new net.Socket();
        const timeout = setTimeout(() => {
            client.destroy();
            reject(new Error('Control API timeout'));
        }, 5000);
        client.connect(CONTROL_PORT, CONTROL_HOST, () => {
            client.end(JSON.stringify(data) + '\n');
        });
        let buf = '';
        client.on('data', (chunk) => { buf += chunk.toString(); });
        client.on('end', () => {
            clearTimeout(timeout);
            try {
                const response = JSON.parse(buf);
                // Fail the caller when the fixture rejects a command. A silent
                // ok:false hides bad fixture state and turns it into a later
                // missing-element timeout that blames the app.
                if (response.ok === false) {
                    reject(new Error(`fixture control command rejected (${String(data.cmd)}): ${String(response.error)}`));
                    return;
                }
                resolve(response);
            }
            catch (err) { reject(err instanceof SyntaxError ? new Error('Invalid response: ' + buf) : err); }
        });
        client.on('error', (err) => { clearTimeout(timeout); reject(err); });
    });
}

// Every command below is one the fixture's own IRC server answers
// (src-svelte/test/irc-server/IRCServer.ts, control-command switch). `waitForChannel` used to sit
// here too: the server's default branch replied "Unknown command: wait_for_channel" and no caller
// read the reply, so a spec that called it believed it had waited for something it had not waited
// for. A helper that cannot fail is not a check.
export const irc = {
    sendMessage: (channel: string, text: string) =>
        sendCommand({ cmd: 'send_message', channel, text }),

    sendNotice: (channel: string, text: string) =>
        sendCommand({ cmd: 'send_notice', channel, text }),

    sendColored: (channel: string, text: string, fg?: string, bg?: string) =>
        sendCommand({ cmd: 'colored_message', channel, text, fg, bg }),

    botJoin: (channel: string) =>
        sendCommand({ cmd: 'join', channel }),

    botPart: (channel: string) =>
        sendCommand({ cmd: 'part', channel }),

    botQuit: () =>
        sendCommand({ cmd: 'quit' }),

    botNick: (nickname: string) =>
        sendCommand({ cmd: 'nick', nickname }),

    /**
     * Which registered clients the fixture server holds in a channel.
     *
     * Read-only, and the only way to prove a membership change took effect: a spec that parts or
     * rejoins the shared bot otherwise leaves the channel's membership to whatever the last spec
     * did, and a later spec asserts on a nicklist it never arranged.
     */
    channelMembers: (channel: string) =>
        sendCommand({ cmd: 'status', channel }).then((res) =>
            Array.isArray(res.members) ? (res.members as string[]) : [],
        ),

    setTopic: (channel: string, text: string) =>
        sendCommand({ cmd: 'topic', channel, text }),

    /**
     * Apply one signed batch of mode letters (e.g. '+nt' or '-nt') to a channel on
     * the fixture server; the server rejects batches with spaces. It stores the
     * modes — later joins get them in 324 — and broadcasts the MODE line to
     * members, so an already-open buffer updates live.
     */
    setChannelModes: (channel: string, modes: string) =>
        sendCommand({ cmd: 'mode', channel, modes }),

    raw: (raw: string) =>
        sendCommand({ cmd: 'raw', raw }),


    sendPm: (nick: string, text: string) =>
        sendCommand({ cmd: 'send_pm', nick, text }),
};

/**
 * Send a sequence of channel messages over ONE control connection.
 *
 * Each command is still sent and acknowledged one at a time, so the pacing the
 * app sees is unchanged; only the socket churn goes away. A 2000-message flood
 * sent as 2000 separate connections ran the host out of ephemeral ports partway
 * through a benchmark batch (ECONNREFUSED / EADDRNOTAVAIL on the control port),
 * which read as a failed experiment rather than as a harness defect.
 */
export function sendSequence(channel: string, texts: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
        const client = new net.Socket();
        const timeout = setTimeout(() => {
            client.destroy();
            reject(new Error('Control sequence timeout'));
        }, 120000);
        let sent = 0;
        let buf = '';

        const queueNext = () => {
            if (sent >= texts.length) {
                clearTimeout(timeout);
                client.end();
                resolve();
                return;
            }
            client.write(JSON.stringify({
                cmd: 'send_message', channel, text: texts[sent], more: true,
            }) + '\n');
        };

        client.connect(CONTROL_PORT, CONTROL_HOST, queueNext);
        client.on('data', (chunk) => {
            buf += chunk.toString();
            let nl: number;
            while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl).trim();
                buf = buf.slice(nl + 1);
                if (!line) continue;
                let parsed: ControlResponse;
                try { parsed = JSON.parse(line); }
                catch {
                    clearTimeout(timeout); client.destroy();
                    reject(new Error('Invalid response: ' + line)); return;
                }
                if (parsed.success === false || parsed.error) {
                    clearTimeout(timeout); client.destroy();
                    reject(new Error(String(parsed.error ?? 'control command failed'))); return;
                }
                sent++;
                queueNext();
            }
        });
        client.on('error', (err) => { clearTimeout(timeout); reject(err); });
    });
}
