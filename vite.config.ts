import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { execSync } from 'node:child_process';
import { sveltekit } from '@sveltejs/kit/vite';

import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// Capture the latest git commit hash at build time for display in settings.
// Priority: GIT_COMMIT env var (Docker build-arg) > git command > "unknown".
// An empty or whitespace-only GIT_COMMIT counts as unset: `??` alone would accept
// it and render "Glowing Bear version 0.23.1 ()" in Settings.
const gitCommit =
    process.env.GIT_COMMIT?.trim() ||
    (() => {
        try {
            return execSync('git rev-parse --short HEAD', { cwd: import.meta.dirname })
                .toString()
                .trim();
        } catch {
            return 'unknown';
        }
    })();

// $lib and $components are `#lib` / `#components` subpath imports declared in
// package.json "imports" — Kit 3 deprecated the `alias` option.
// BASE_PATH is operator-supplied (Docker/Tauri hosting under a sub-path), and Kit 3
// accepts only '' or a path that starts with '/'. An env var is a string, so the
// shape is normalised here instead of passed through unchecked: a bare "glow" would
// otherwise be a type error at build time or a site with relative asset URLs.
function kitBase(): '' | `/${string}` {
    const raw = process.env.BASE_PATH ?? '';
    if (raw === '') return '';
    return raw.startsWith('/') ? (raw as `/${string}`) : `/${raw}`;
}
export default defineConfig({
    define: { __GIT_COMMIT__: JSON.stringify(gitCommit) },
    plugins: [
        sveltekit({
            preprocess: vitePreprocess(),
            csp: {
                // The app loads no inline scripts of its own, so script-src is
                // 'self' and Kit's generated startup script gets a hash from
                // the prerendered pages. style-src keeps 'unsafe-inline'
                // because the app sets inline style attributes (position,
                // font size, CSS variables) throughout. connect-src must stay
                // open: the relay address is operator-supplied over ws, wss,
                // http or https. img-src stays open over http and https for
                // the same reason: chat messages carry arbitrary image URLs
                // and the media embed renders them, so a closed img-src
                // breaks every remote image — the PluginEmbed spec loads a
                // remote image and decodes it, and it failed under a
                // 'self'-only img-src. frame-src stays open because the
                // embed table frames third-party players; the embed sandbox,
                // not this directive, is what constrains them. This is the
                // backstop that stops an injected script from running even
                // if one ever reaches the page.
                mode: 'auto',
                directives: {
                    'default-src': ["'self'"],
                    'script-src': ["'self'"],
                    'style-src': ["'self'", "'unsafe-inline'"],
                    'img-src': ["'self'", 'data:', 'blob:', 'http:', 'https:'],
                    'connect-src': ["'self'", 'ws:', 'wss:', 'http:', 'https:'],
                    'font-src': ["'self'", 'data:'],
                    'frame-src': ['*'],
                    'worker-src': ["'self'"],
                    'object-src': ["'none'"],
                    'base-uri': ["'none'"],
                    'form-action': ["'self'"],
                    'frame-ancestors': ["'none'"],
                },
            },
            paths: { base: kitBase() },
            adapter: adapter({
                pages: 'build',
                assets: 'build',
                fallback: '404.html',
                precompress: false,
                strict: false
            }),
            outDir: 'src-svelte/.svelte-kit',
            files: {
                appTemplate: 'src-svelte/src/app.html',
                routes: 'src-svelte/src/routes',
                serviceWorker: 'src-svelte/src/service-worker/index.ts',
                hooks: { server: 'src-svelte/src/hooks.server.ts' }
            }
        }),
        tailwindcss({ optimize: false })
    ],
    optimizeDeps: { exclude: ['@lucide/svelte'] },
    ssr: { noExternal: ['@lucide/svelte'] },
    build: { target: 'es2022' },
    server: {
        port: 8001,
        forwardConsole: true,
        fs: {
            allow: ['src-svelte/src'],
        },
        watch: {
            ignored: [
                '**/node_modules/**',
                '**/.git/**',
                '**/build/**',
                '**/.svelte-kit/**',
                '**/src-tauri/**',
                '**/.opencode/**',
                '**/.playwright-mcp/**',
                '**/.pi/**',
                '**/.github/**',
                '**/.claude/**',
                '**/src-svelte/e2e/**',
                '**/src-svelte/test/**',
                '**/test/**',
                '**/test-results/**',
                '**/playwright-report/**',
                '**/doc/**',
                '**/docs/**',
                // Nothing imports markdown, so it must not reach the watch graph: a watched
                // non-module change reloads every open page.
                '**/*.md',
                '**/plans/**',
                '**/specs/**',
                '**/library/**',
                '**/coverage/**',
                '**/src-angular/**',
                '*.tsbuildinfo',
            ],
        },
    },
});
