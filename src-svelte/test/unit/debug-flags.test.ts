/**
 * Release builds must not carry the debug flags.
 *
 * `lib/debug.ts` gates every flag on `import.meta.env.DEV`. Under Vitest DEV is
 * true, so this file re-imports the module with DEV stubbed to false — the
 * production value — and asserts the constants themselves, not the log calls.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import * as devFlags from '#lib/debug.ts';
import { redactSendPayload } from '#lib/debug.ts';

const FLAG_NAMES = [
    'DEBUG_NICKLIST',
    'DEBUG_WEECHAT_COMMANDS',
    'DEBUG_CONNECTION',
    'DEBUG_HANDLERS',
    'DEBUG_BUFFERS',
    'DEBUG_HOTLIST',
    'DEBUG_NOTIFICATIONS',
    'DEBUG_TOAST',
    'DEBUG_PLUGIN',
    'DEBUG_INPUT',
    'DEBUG_METADATA',
    'DEBUG_FORM',
];

describe('debug flags are off in a production build', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it('every exported flag is false when DEV is false', async () => {
        vi.stubEnv('DEV', false);
        vi.resetModules();
        const mod = await import('#lib/debug.ts');
        for (const name of FLAG_NAMES) {
            expect((mod as Record<string, unknown>)[name], name).toBe(false);
        }
    });

    it('the dev environment keeps the per-area flags available', () => {
        // Playwright drives the dev server, where DEV is true; a spec that
        // waits on a debug log line depends on this shape.
        expect(import.meta.env.DEV).toBe(true);
        for (const name of FLAG_NAMES.filter((n) => n !== 'DEBUG_NICKLIST')) {
            expect((devFlags as Record<string, unknown>)[name], name).toBe(true);
        }
        expect(devFlags.DEBUG_NICKLIST).toBe(false);
    });
});

describe('sendWs redacts the init payload', () => {
    it('an init frame never reaches the log with its credential', () => {
        expect(redactSendPayload('init(plain)', 'init plain:s3cret-passwd')).toBe('(redacted)');
        expect(redactSendPayload('init(pbkdf2+sha512)', 'init pbkdf2+sha512:salt:iter:key')).toBe('(redacted)');
        expect(redactSendPayload('init(sha256-native)', 'init sha256:deadbeef')).toBe('(redacted)');
    });

    it('non-init frames keep their payload', () => {
        expect(redactSendPayload('msg:#glowing-bear', 'msg:test')).toBe('msg:test');
        expect(redactSendPayload('', 'raw frame')).toBe('raw frame');
    });
});