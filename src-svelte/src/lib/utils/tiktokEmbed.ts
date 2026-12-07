/**
 * The TikTok embed callback.
 *
 * TikTok is the one embed whose document is not assembled by the table in
 * `urlEmbeds.ts`: the oembed endpoint answers with HTML, and the frame has to
 * run that HTML plus TikTok's embed script. `BufferLineRow` names the URL and
 * hands this callback to `PluginEmbed`; the frame's sandbox is what keeps the
 * fetched HTML away from the app's origin — scripts may run, same-origin may
 * not. `embed-builders.test.ts` drives this callback with a mocked fetch and
 * pins that sandbox, so a later edit that widens it fails the test.
 */
import type { EmbedCallbackContext } from '#lib/types.ts';

/** The oembed endpoint TikTok's embed script is fetched through. */
const OEMBED_URL = 'https://www.tiktok.com/oembed';

/** The embed script the fetched document loads. */
const EMBED_SCRIPT = 'https://www.tiktok.com/embed.js';

/**
 * Build the callback `PluginEmbed` runs when the reader clicks "Show TikTok".
 * The callback fetches the oembed HTML and writes it, with the embed script,
 * into a sandboxed srcdoc frame inside the embed area.
 */
export function buildTikTokEmbedCallback(url: string): (this: EmbedCallbackContext) => void {
    return function () {
        const el = this.getElement();
        if (!el) return;
        // The script uses document.write(), so everything goes inside a
        // sandboxed srcdoc iframe rather than the page.
        fetch(`${OEMBED_URL}?url=${encodeURIComponent(url)}`)
            .then((r) => r.json())
            .then((data: { html?: string }) => {
                const iframe = document.createElement('iframe');
                iframe.className = 'embed';
                iframe.width = '100%';
                iframe.height = '650px';
                iframe.frameBorder = '0';
                // Scripts may run; same-origin may not. The fetched HTML is
                // remote content and must stay away from the app's DOM,
                // storage and origin.
                iframe.sandbox = 'allow-scripts allow-popups';
                // Break up <script> to prevent Svelte parser confusion.
                iframe.srcdoc = (data.html ?? '') + `<scr` + `ipt src="${EMBED_SCRIPT}"></scr` + `ipt>`;

                el.innerHTML = '';
                el.appendChild(iframe);
            })
            .catch((e) => {
                console.error('[TikTok embed] fetch failed:', e);
            });
    };
}