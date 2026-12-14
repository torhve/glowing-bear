/**
 * Is focus currently held by something the user is typing into?
 *
 * The global keyboard shortcuts must not fire while the composer, a settings
 * field or any other editable element has focus. Alt+1..9 and Alt+J are fine
 * there, but Alt+7 is how a Norwegian layout types a pipe: a shortcut that
 * steals it makes the channel untypeable, which is worse than a shortcut that
 * occasionally does not fire.
 *
 * Contenteditable is part of the rule alongside the three editable tags. The
 * composer is a textarea today, so that half looks redundant, but an editable
 * element inside a dialog would not be, and the four call sites all checked it.
 */
export function isTypingTarget(el: Element | null = document.activeElement): boolean {
    const tag = el?.tagName || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return (el as HTMLElement | null)?.isContentEditable === true;
}

/** Controls that handle Enter or Space themselves, natively or through their ARIA role. */
const KEY_OWNING_CONTROLS = [
    'button', 'summary', 'a[href]',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="switch"]', '[role="radio"]',
    '[role="tab"]', '[role="menuitem"]', '[role="option"]',
].join(', ');

/**
 * Does the element, or the control it sits in, take Enter and Space as its own keys?
 *
 * A page-wide key handler must leave these keys alone there: a field types them,
 * a button or a summary is pressed by them, a link follows Enter, and a widget
 * with an interactive role handles them itself. The connect page and the
 * type-to-focus handler both ask this, so a new kind of control is added here once.
 */
export function controlOwnsKey(el: Element | null): boolean {
    if (!el) return false;
    if (isTypingTarget(el)) return true;
    return el.closest(KEY_OWNING_CONTROLS) !== null;
}
