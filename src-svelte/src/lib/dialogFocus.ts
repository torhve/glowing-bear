/**
 * Focus a dialog's input while its popover is opening.
 *
 * Chromium dispatches `toggle` a frame after the popover becomes visible, which
 * delays auto-focus enough to swallow a fast first keystroke. `beforetoggle`
 * fires synchronously inside showPopover(), so focus from there — deferred one
 * microtask, by which time the popover is shown and the input is focusable.
 *
 * Call this from a `beforetoggle` handler that has already decided the transition
 * is an opening one. The guard stays with the caller because a dialog may have
 * its own state to commit on the same event, and it must not commit that on a
 * closing transition either.
 *
 * A `popovertarget` opening is not `showPopover()`: the browser moves focus
 * to the dialog's first focusable element after the microtask above runs, so
 * that attempt loses. This function therefore also registers a one-shot
 * `toggle` listener that re-focuses once the popover is shown. Callers do
 * not need their own `toggle` handling; every dialog that calls this from
 * `beforetoggle` gets both attempts.
 */
export function focusWhenPopoverOpens(
    inputId: string,
    options: { select?: boolean } = {},
): void {
    const focusInput = () => {
        const input = document.getElementById(inputId) as HTMLInputElement | null;
        input?.focus();
        if (options.select) input?.select();
    };
    queueMicrotask(focusInput);

    // Second attempt, after the popover is shown: the `popovertarget` path
    // moves focus to the first focusable element after the microtask above.
    const dialog = document
        .getElementById(inputId)
        ?.closest('dialog');
    dialog?.addEventListener('toggle', (event: ToggleEvent) => {
        if (event.newState !== 'open') return;
        queueMicrotask(focusInput);
    }, { once: true });
}
