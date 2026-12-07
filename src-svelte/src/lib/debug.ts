// Debug logging flags — flip these to re-enable console spam during debugging
// Every flag is gated on import.meta.env.DEV, so a release bundle compiles the
// constants to false and drops the log calls. The dev server (and the E2E run
// that drives it) keeps DEV true, so flags stay available there.
const DEV = import.meta.env.DEV;

export const DEBUG_NICKLIST = false;
export const DEBUG_WEECHAT_COMMANDS = DEV && true;
export const DEBUG_CONNECTION = DEV && true;
export const DEBUG_HANDLERS = DEV && true;
export const DEBUG_BUFFERS = DEV && true;
export const DEBUG_HOTLIST = DEV && true;
export const DEBUG_NOTIFICATIONS = DEV && true;
export const DEBUG_TOAST = DEV && true;
export const DEBUG_PLUGIN = DEV && true;
export const DEBUG_INPUT = DEV && true;
export const DEBUG_METADATA = DEV && true;
export const DEBUG_FORM = DEV && true;

// The init frame carries the credential: a plaintext password, an unsalted
// hash, or salt plus derived key prefix. sendWs never logs its payload, in
// any build — this redaction stands on its own, not on the debug flag.
export function redactSendPayload(label: string, text: string): string {
    return label.startsWith('init') ? '(redacted)' : text;
}