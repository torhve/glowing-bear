/**
 * Which elements keep Enter and Space for themselves.
 *
 * The connect page connects on Enter and the chat view sends printable keys to
 * the composer. Both must leave the key to a control that has focus, so a space
 * reaches a password field and Space presses a button. They ask
 * `controlOwnsKey`, and these cases pin its answer.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { controlOwnsKey } from '#lib/domFocus.ts';

function render(html: string): HTMLElement {
    document.body.innerHTML = html;
    const el = document.querySelector<HTMLElement>('[data-probe]');
    if (!el) throw new Error('no probe');
    return el;
}

afterEach(() => {
    document.body.innerHTML = '';
});

describe('controlOwnsKey', () => {
    const owners: Array<[string, string]> = [
        ['a text field', '<input data-probe>'],
        ['a checkbox', '<input type="checkbox" data-probe>'],
        ['a textarea', '<textarea data-probe></textarea>'],
        ['a select', '<select data-probe></select>'],
        ['a button', '<button data-probe>Go</button>'],
        ['an icon inside a button', '<button><svg data-probe></svg></button>'],
        ['a summary', '<details><summary data-probe>Help</summary></details>'],
        ['a link', '<a href="#x" data-probe>Link</a>'],
        ['an element with a button role', '<div role="button" tabindex="0" data-probe>Row</div>'],
        ['an element with a switch role', '<div role="switch" tabindex="0" data-probe>On</div>'],
        ['an element with a tab role', '<div role="tab" tabindex="0" data-probe>Tab</div>'],
    ];
    for (const [label, html] of owners) {
        it(`leaves the key to ${label}`, () => {
            expect(controlOwnsKey(render(html))).toBe(true);
        });
    }

    const others: Array<[string, string]> = [
        ['the page body', '<p data-probe>Text</p>'],
        ['a heading', '<h1 data-probe>Glowing Bear</h1>'],
        ['a link without a target', '<a data-probe>Anchor</a>'],
        ['a landmark', '<main data-probe>Chat</main>'],
    ];
    for (const [label, html] of others) {
        it(`takes the key on ${label}`, () => {
            expect(controlOwnsKey(render(html))).toBe(false);
        });
    }

    it('takes the key when nothing has focus', () => {
        expect(controlOwnsKey(null)).toBe(false);
    });
});
